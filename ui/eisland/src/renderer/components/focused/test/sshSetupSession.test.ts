/* eIsland · GPL-3.0-or-later. */
import {afterEach,expect,it,vi} from 'vitest';
import {sshSessionFor,TICKET_MS} from '../sshSetupSession';
import type {SshHost,SshSample} from '../sshSampling';

const host:SshHost={id:'first',user:'a',host:'one.example',port:22};
const sample:SshSample={at:0,cpu:0,memory:{used:0,total:1},swap:{used:0,total:0},load:[0,0,0],uptime:0,disks:[],processes:[]};
const fields={user:'b',host:'two.example',port:'2200'};
const oldKey={keyRef:'opaque',label:'old.key'};
const review={ticket:'first-ticket',algorithm:'ed25519',fingerprint:'SHA256:first'};
type Reply<T>={ok:boolean;result:T;error?:string};
const ok=<T>(result:T):Reply<T>=>({ok:true,result});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {resolve,promise};}
function setup(){
  const api={view:vi.fn(async()=>ok({hosts:[host]})),chooseKey:vi.fn(async()=>ok<typeof oldKey|null>(oldKey)),
    inspect:vi.fn(async()=>ok(review)),connect:vi.fn(async()=>ok({id:'second',sample})),
    read:vi.fn(async()=>ok(sample)),remove:vi.fn(async()=>ok(true)),releaseKey:vi.fn(async(_ref:string)=>ok(true))};
  const session=sshSessionFor(api);return {api,session,draft:()=>session.snapshot().draft};
}
afterEach(()=>vi.useRealTimers());

it('keeps a new server draft separate when changing or cancelling a saved login',async()=>{
  const {api,session,draft}=setup();
  await session.load();
  session.add();session.edit(fields);await session.pick();await session.inspect();session.close();
  session.reconnect(host);
  expect(draft().replaceId).toBe(host.id);
  session.close();
  expect(draft()).toMatchObject({...fields,key:oldKey,review:null});
  expect(draft().replaceId).toBeUndefined();
  expect(api.releaseKey).not.toHaveBeenCalled();
  session.reconnect(host);
  session.edit({method:'password'});
  await session.inspect();
  api.connect.mockResolvedValueOnce(ok({id:host.id,sample}));
  await session.connect(draft().review!,'fixture',true);
  expect(session.snapshot().hosts).toHaveLength(1);
  expect(draft()).toMatchObject({...fields,key:oldKey,review:null});
  expect(draft().replaceId).toBeUndefined();
  session.discard();
  expect(api.releaseKey).toHaveBeenCalledWith('opaque');
});

it('keeps only a ref and basename; cancellation, picker failures and failed releases leave the usable selection intact',async()=>{
  const {api,session,draft}=setup();session.edit(fields);await session.pick();
  api.chooseKey.mockResolvedValueOnce(ok(null)).mockRejectedValueOnce(Error('private filesystem detail'));
  await session.pick();expect(draft().key).toEqual(oldKey);
  await session.pick();expect(draft()).toMatchObject({key:oldKey,error:'ssh_unavailable'});
  expect(api.releaseKey).not.toHaveBeenCalled();
  api.chooseKey.mockResolvedValueOnce(ok({keyRef:'next',label:'C:\\secret/path\\worker.key'}));
  api.releaseKey.mockRejectedValueOnce(Error('unavailable'));await session.pick();
  expect(draft().key).toEqual({keyRef:'next',label:'worker.key'});expect(api.releaseKey).toHaveBeenCalledWith('opaque');
  session.discard();expect(api.releaseKey.mock.calls).toEqual([['opaque'],['next']]);
  expect(draft()).toMatchObject({host:'',user:'',port:'22',key:null});
});
it('discards a pending picker and releases its late ref without reviving the abandoned draft',async()=>{
  const {api,session,draft}=setup();await session.pick();session.edit(fields);
  const late=deferred<Reply<typeof oldKey|null>>();api.chooseKey.mockReturnValueOnce(late.promise);
  const wait=session.pick();session.discard();session.edit({host:'fresh.example'});
  late.resolve(ok({keyRef:'unused',label:'unused.key'}));await wait;
  expect(draft()).toMatchObject({host:'fresh.example',key:null,pending:null,error:''});
  expect(api.releaseKey.mock.calls).toEqual([['opaque'],['unused']]);
});
it('ignores a discarded inspection response even after a new host and key have been entered',async()=>{
  const {api,session,draft}=setup();session.edit(fields);await session.pick();
  const late=deferred<Reply<typeof review>>();api.inspect.mockReturnValueOnce(late.promise);
  const wait=session.inspect();session.discard();session.edit({...fields,host:'other.example'});
  api.chooseKey.mockResolvedValueOnce(ok({keyRef:'other',label:'other.key'}));await session.pick();
  late.resolve(ok(review));await wait;
  expect(draft()).toMatchObject({host:'other.example',key:{keyRef:'other'},review:null,error:''});expect(api.connect).not.toHaveBeenCalled();
});
it('rejects an old trust click after address or key edits, even if inspection returns the same ticket string',async()=>{
  const {api,session,draft}=setup();session.edit(fields);await session.pick();await session.inspect();
  const first=draft().review!;session.edit({host:'new.example'});await session.inspect();
  await session.connect(first);expect(api.connect).not.toHaveBeenCalled();
  const second=draft().review!;await session.pick();await session.inspect();
  await session.connect(second);expect(api.connect).not.toHaveBeenCalled();
  await session.connect(draft().review!);expect(api.connect).toHaveBeenCalledExactlyOnceWith(review.ticket);
});
it.each(['timer','suspended timer','backend'] as const)('expires a ticket (%s) and can inspect again using the same fields and key',async mode=>{
  vi.useFakeTimers();const {api,session,draft}=setup();session.edit(fields);await session.pick();await session.inspect();
  const checked=draft().review!;
  if(mode==='timer')vi.advanceTimersByTime(TICKET_MS);
  if(mode==='suspended timer')vi.setSystemTime(checked.expiresAt+1);
  if(mode==='backend')api.connect.mockResolvedValueOnce({...ok({id:'',sample}),ok:false,error:'ssh_expired'});
  await session.connect(checked);
  expect(api.connect).toHaveBeenCalledTimes(mode==='backend'?1:0);
  expect(draft()).toMatchObject({...fields,key:oldKey,review:null,pending:null,error:'ssh_expired',ticketExpired:true});
  await session.inspect();expect(api.inspect).toHaveBeenCalledTimes(2);expect(api.chooseKey).toHaveBeenCalledTimes(1);
  expect(draft().review?.fingerprint).toBe(review.fingerprint);session.discard();
});
it('deduplicates view, picker, inspect and connect across subscriptions and preserves a completed second host against a stale view',async()=>{
  const {api,session,draft}=setup();await session.load();session.add();session.edit(fields);
  const view=deferred<Reply<{hosts:SshHost[]}>>();api.view.mockReturnValueOnce(view.promise);
  const pendingView=session.load();expect(session.load()).toBe(pendingView);
  const oldListener=vi.fn(),off=session.subscribe(oldListener);
  const picker=deferred<Reply<typeof oldKey|null>>();api.chooseKey.mockReturnValueOnce(picker.promise);
  const picking=session.pick();off();oldListener.mockClear();
  const again=sshSessionFor(api);expect(again).toBe(session);const listener=vi.fn(),stop=again.subscribe(listener);
  await again.pick();picker.resolve(ok(oldKey));await picking;
  expect(oldListener).not.toHaveBeenCalled();expect(listener).toHaveBeenCalled();stop();
  const inspected=session.inspect();await again.inspect();await inspected;
  const checked=draft().review!;const late=deferred<Reply<{id:string;sample:SshSample}>>();api.connect.mockReturnValueOnce(late.promise);
  const saving=session.connect(checked);session.discard();await again.connect(checked);
  expect(draft().pending).toBe('connect');late.resolve(ok({id:'second',sample}));await saving;
  view.resolve(ok({hosts:[host]}));await pendingView;
  for(const method of [api.chooseKey,api.inspect,api.connect,api.releaseKey])expect(method).toHaveBeenCalledOnce();
  expect(api.view).toHaveBeenCalledTimes(2);expect(session.snapshot()).toMatchObject({selected:'second',seed:sample,adding:false,
    hosts:[host,{id:'second',host:'two.example',user:'b',port:2200}],draft:{key:null,host:'',user:'',port:'22',review:null}});
  expect(sshSessionFor({...api}).snapshot().draft.key).toBeNull();
});

it('keeps the password out of host discovery, saved form drafts and error messages',async()=>{
  const {api,session,draft}=setup();
  session.edit({...fields,method:'password'});
  await session.inspect();
  expect(api.inspect).toHaveBeenCalledWith({host:fields.host,port:2200,user:fields.user,method:'password'});
  expect(api.chooseKey).not.toHaveBeenCalled();
  const approved=draft().review!;
  expect(approved.fingerprint).toEqual(review.fingerprint);
  api.connect.mockRejectedValueOnce(Error('backend message must be hidden'));
  await session.connect(approved,'fixture-only');
  expect(api.connect).toHaveBeenCalledWith({ticket:approved.ticket,password:'fixture-only',remember:false});
  expect(JSON.stringify(session.snapshot())).not.toMatch(/fixture-only|backend message/);
  expect(draft().review).toBeNull();
  await session.connect(approved,'fixture-only',true);
  expect(api.connect).toHaveBeenCalledTimes(1);
  await session.inspect();
  await session.connect(draft().review!,'fixture-only',true);
  expect(api.connect).toHaveBeenLastCalledWith({ticket:approved.ticket,password:'fixture-only',remember:true});
  expect(JSON.stringify(session.snapshot())).not.toContain('fixture-only');
});
