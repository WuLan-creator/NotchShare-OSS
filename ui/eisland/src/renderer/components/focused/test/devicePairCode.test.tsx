/* eIsland · GPL-3.0-or-later. */
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {ReactNode} from 'react';
import {findElement,hookMocks,invoke,textContent} from '../../test/elementHarness';
import {lifecycleHooks,renderWithHooks,resetLifecycle,runEffects,unmountHooks} from '../../components/test/contentLifecycleHarness';
import {PairCodeDisclosure,PairCodeConnect} from '../DevicePairCode';
vi.mock('react',async load=>({...await load<typeof import('react')>(),...hookMocks,...lifecycleHooks}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(key:string)=>key})}));
const id='012345678',code='007654';
const ok=(result:unknown)=>({ok:true,result});
const tagged=(tree:ReactNode,k:string)=>findElement(tree,e=>'data-pair-'+k in e.props);
const render=(draw:()=>ReactNode)=>{const tree=renderWithHooks(draw);runEffects();return tree;};
const action=vi.fn<(name:string,fields?:Record<string,unknown>)=>Promise<{ok:boolean;result?:unknown;error?:string}>>();
const home=()=>render(()=>PairCodeDisclosure()),form=()=>render(PairCodeConnect);
const click=(tree:ReactNode,k:string)=>invoke(tagged(tree,k),'onClick');
const input=(k:string,value:string)=>invoke(tagged(form(),k),'onChange',{target:{value}});
const submit=()=>invoke(tagged(form(),'connect-form'),'onSubmit',{preventDefault:vi.fn()});
beforeEach(()=>{
  resetLifecycle();action.mockReset();
  vi.stubGlobal('window',Object.assign(new EventTarget(),{notchCandidate:{action}}));
  vi.stubGlobal('document',Object.assign(new EventTarget(),{hidden:false}));
});
afterEach(()=>{unmountHooks();vi.unstubAllGlobals();vi.useRealTimers();});
it('loads only the nine-digit ID, masks until explicit reveal and clears after expiry or blur',async()=>{
  vi.useFakeTimers();vi.setSystemTime(1700000000000);
  action.mockImplementation(async name=>ok(name==='pair_code_view'?{id}:{id,code,expires:1700000002}));
  home();await vi.advanceTimersByTimeAsync(0);
  expect(textContent(tagged(home(),'id'))).toBe(id);expect(textContent(tagged(home(),'code'))).toBe('••••••');
  expect(action.mock.calls.map(([n])=>n)).toEqual(['pair_code_view']);
  await click(home(),'eye');expect(textContent(tagged(home(),'code'))).toBe(code);
  expect(tagged(home(),'eye').props['aria-pressed']).toBe(true);await click(home(),'eye');expect(textContent(home())).not.toContain(code);
  await click(home(),'eye');window.dispatchEvent(new Event('blur'));expect(textContent(home())).not.toContain(code);
  await click(home(),'eye');home();await vi.advanceTimersByTimeAsync(2000);expect(textContent(home())).not.toContain(code);
  expect(tagged(home(),'error').props['data-pair-error']).toBe('expired');
});
it('rejects expired or wrong-device reveals and ignores late replies after blur or unmount',async()=>{
  let finish!:(v:{ok:boolean;result:unknown})=>void;const result={id,code,expires:Math.ceil(Date.now()/1000)+60};
  action.mockResolvedValueOnce(ok({id}));home();await vi.waitFor(()=>expect(textContent(tagged(home(),'id'))).toBe(id));
  action.mockResolvedValueOnce(ok({...result,id:'999999999'}));await click(home(),'eye');expect(textContent(home())).not.toContain(code);
  action.mockResolvedValueOnce(ok({...result,expires:1}));await click(home(),'eye');expect(textContent(home())).not.toContain(code);
  action.mockImplementationOnce(()=>new Promise(r=>{finish=r;}));const beforeBlur=click(home(),'eye');window.dispatchEvent(new Event('blur'));
  finish(ok(result));await beforeBlur;expect(textContent(home())).not.toContain(code);
  action.mockImplementationOnce(()=>new Promise(r=>{finish=r;}));const old=click(home(),'eye');unmountHooks();resetLifecycle();
  action.mockResolvedValueOnce(ok({id}));home();finish(ok(result));await old;
  expect(textContent(home())).not.toContain(code);
});
it('allows a retry when the public ID action is unavailable and never substitutes a long peer identity',async()=>{
  action.mockResolvedValueOnce({ok:false,error:'unknown_action'});home();
  await vi.waitFor(()=>expect(tagged(home(),'error').props['data-pair-error']).toBe('unsupported'));
  expect(tagged(home(),'eye').props.disabled).toBe(true);
  action.mockResolvedValueOnce(ok({id}));click(home(),'retry');home();
  await vi.waitFor(()=>expect(textContent(tagged(home(),'id'))).toBe(id));
});
it('submits exact strings once, disables pending controls and discards the code before completion',async()=>{
  let finish!:(v:{ok:boolean;error:string})=>void;
  action.mockImplementation(()=>new Promise(r=>{finish=r;}));
  for(const [badId,badCode] of [['123','123456'],['1234567890','123456'],['12345a789','123456'],[id,'01234x'],[id,'1234567']]){
    input('peer-id',badId);input('peer-code',badCode);expect(tagged(form(),'submit').props.disabled).toBe(true);await submit();
  }
  expect(action).not.toHaveBeenCalled();input('peer-id',id);input('peer-code',code);
  const job=submit();await submit();expect(tagged(form(),'peer-code').props.value).toBe('');
  expect(tagged(form(),'connect-form').props['aria-busy']).toBe(true);
  expect(action).toHaveBeenCalledExactlyOnceWith('pair_code_connect',{device_id:id,code});
  finish({ok:false,error:'pair_code_not_found'});await job;expect(tagged(form(),'feedback').props['data-pair-feedback']).toBe('notFound');
  expect(tagged(form(),'peer-id').props.value).toBe(id);expect(tagged(form(),'peer-code').props.value).toBe('');
  input('peer-code',code);action.mockResolvedValueOnce(ok(true));await submit();
  expect(tagged(form(),'peer-id').props.value).toBe('');expect(tagged(form(),'feedback').props['data-pair-feedback']).toBe('paired');
});
it.each([['pair_code_locked','limited'],['pair_code_ambiguous','ambiguous'],['pair_code_self','self'],['pair_code_storage','storage'],
  ['pair_code_expired','expired'],['pair_code_invalid','rejected'],['pair_code_mismatch','rejected'],['pair_code_busy','busy'],
  ['pair_code_unavailable','unavailable'],['unknown_action','unsupported'],['unexpected sensitive detail','connectFailed']])(
  'localizes %s without echoing bridge errors',async(error,key)=>{
    action.mockResolvedValueOnce({ok:false,error});input('peer-id',id);input('peer-code',code);await submit();
    expect(textContent(tagged(form(),'feedback'))).toBe('devicePair.'+key);expect(tagged(form(),'peer-code').props.value).toBe('');
});

it.each([[true,true],[undefined,false],[false,false]])('uses the explicit capability from pair_code_view (%s)',async(canAdd,expected)=>{
  const onCapability=vi.fn();
  action.mockResolvedValueOnce(ok({id,canAdd}));
  render(()=>PairCodeDisclosure({onCapability}));
  await vi.waitFor(()=>expect(onCapability).toHaveBeenCalledWith(expected));
  expect(action.mock.calls.map(([name])=>name)).toEqual(['pair_code_view']);
});
it('adds without requesting a switch, even when already paired',async()=>{
  const onPending=vi.fn();
  const draw=()=>render(()=>PairCodeConnect({workspaceMode:'add',onPending}));
  const send=()=>invoke(tagged(draw(),'connect-form'),'onSubmit',{preventDefault:vi.fn()});
  let done!:(v:ReturnType<typeof ok>)=>void;
  action.mockImplementationOnce(()=>new Promise(r=>{done=r;}));
  invoke(tagged(draw(),'peer-id'),'onChange',{target:{value:id}});
  invoke(tagged(draw(),'peer-code'),'onChange',{target:{value:code}});
  const task=send();await send();
  expect(action).toHaveBeenCalledExactlyOnceWith('pair_code_connect',{add:{device_id:id,code}});
  expect(onPending.mock.calls).toEqual([[true]]);
  expect(tagged(draw(),'peer-code').props.value).toBe('');
  unmountHooks();done(ok(true));await task;
  expect(onPending.mock.calls).toEqual([[true],[false]]);
});
it('binds replacement to the authorized existing peer and never submits an unbound replacement',async()=>{
  let peerId:string|undefined;
  const draw=()=>render(()=>PairCodeConnect({workspaceMode:'replace',currentPeer:{id:peerId,name:'trusted'}}));
  const send=()=>invoke(tagged(draw(),'connect-form'),'onSubmit',{preventDefault:vi.fn()});
  invoke(tagged(draw(),'peer-id'),'onChange',{target:{value:id}});
  invoke(tagged(draw(),'peer-code'),'onChange',{target:{value:code}});
  await send();expect(action).not.toHaveBeenCalled();
  peerId='known-device';
  expect(textContent(tagged(draw(),'switch-warning'))).toBe('devicePair.switchWarning');
  action.mockResolvedValueOnce({ok:false,error:'pair_code_changed'});
  await send();
  expect(action).toHaveBeenCalledExactlyOnceWith('pair_code_connect',{device_id:id,code,replace_peer:peerId});
  expect(textContent(tagged(draw(),'feedback'))).toBe('devicePair.pairChanged');
});
