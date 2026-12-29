export type ModelProtocol='chat'|'responses'|'anthropic'|'anthropic-bearer'|'gemini';
export interface ModelConnection {id?:string;protocol:ModelProtocol;url:string;key:string}
export interface ModelProfile {id:string;name:string;protocol:ModelProtocol;url:string;models:string[];hasKey:boolean;legacy?:boolean;account?:'codex'}
export interface ModelSelection {profileId:string;model:string;contextId?:string}
export interface ModelQuota {remaining:number;resetsAt:number}
export interface ModelAccountStatus {
  state:'signedOut'|'signingIn'|'signedIn'|'missing';
  error:string|null;
  limits:Partial<Record<'week'|'month',ModelQuota>>;
}
export interface ModelTrial {available:boolean|null; remaining:number|null; limit:number|null; mode:'daily'|'lifetime'}
export interface ModelStatus {secure:boolean;profiles:ModelProfile[];selected:ModelSelection|null;contextId?:string;account?:ModelAccountStatus;trial?:ModelTrial;local?:ModelSelection}
export interface SystemSample {platform:string;cpu_percent:number|null;memory_total:number;memory_used:number;received_at?:number}
export interface FocusedTodo {id:number;text:string;done:boolean;createdAt:number;dueAt?:number|null;dueDate?:string;nextPrompt?:number;priority?:string;description?:string;subTodos?:{id:number;text:string;done:boolean}[]}
export interface TodoAdvanceReminder {id:number;dueAt:number;lead:number;text:string}
export interface DesktopState {expanded:boolean;side:string;todos:FocusedTodo[];prompts:number[];advanceReminders:TodoAdvanceReminder[];error:string}
export interface DesktopTile { id:string; x:number; y:number }
export interface MacAccess {accessibility:boolean; input:boolean; screen:boolean; error:string}
export interface Peer {input?:{enabled:boolean};system?:SystemSample; id:string; name:string; online:boolean; path:string; rtt_ms:number;host?:{protocol:number;online:boolean;path:string;binding:string} }
export interface RemoteState {platform:string;engine_ready:boolean;windows_modes?:'rdp'|'desktop';host_ready:boolean;rdp_ready?:boolean;native_ready?:boolean;console_available?:boolean;console_enabled?:boolean;console_grants?:string[];console_grant_error?:boolean;setting?:boolean;incoming:{id:string;peer:string;state:string;engine?:string;interactive?:boolean}[];grants:string[];controller:{peer:string;state:string}|null;credential:boolean;key_store:boolean;username_hint?:string;error:string;host?:{service:{installed:boolean;ready:boolean;error?:string;status?:{grants:string[]}};pending:{id:string;peer:string;role:string;code:string;expires:number;peer_confirmed:boolean;local_confirmed:boolean}[]}}
export interface Transfer { id:string; peer:string; direction:'send'|'receive'; names:string[]; total:number; done:number; state:string; error:string; updated:number;resumed_bytes?:number;item_count?:number;resumable?:boolean;destination?:string }
export interface Pair { id:string; peer:string; name:string; code:string; expires:number; confirmed:boolean }
export type IslandPage='home'|'files'|'devices'|'server'|'settings';
export type ModuleLifecycle='registered'|'starting'|'running'|'disabled'|'failed';
export interface ModuleSummary {id:string;title:string;enabled:boolean;state:ModuleLifecycle;error:string;permissions:string[];priority:number}
export interface ServerOpsRequest {window_id?:string|null;opened_at?:number|null;window_expires?:number;refresh_timed_out?:boolean;refresh_outcome?:string;auto_refresh_allowed?:boolean;auto_allowed?:boolean;auto_attempts?:number;server:string;id:string;revision:number;job_id:string;job_name:string;state:'pending'|'recognizing'|'shown'|'submitted'|'verifying'|'accepted'|'rejected'|'refreshed'|'expired'|'cancelled'|'handled_elsewhere';expires:number;failures:number;image_mime?:'image/png'|'image/jpeg';image_base64?:string;handled_by?:string;error?:string}
export interface ServerTelemetry {status:'ok'|'partial'|'unavailable'|'unsupported'|'stale';received_at:number|null;sample:{version:number;sampled_at:number|null;interval_seconds:number|null;cpu_percent:number|null;load_average:(number|null)[]|null;memory:{total_bytes:number|null;used_bytes:number|null;available_bytes:number|null;used_percent:number|null}|null;swap:{total_bytes:number|null;used_bytes:number|null;free_bytes:number|null;used_percent:number|null}|null;uptime_seconds:number|null;projects_configured:boolean;disks:{mount:string;total_bytes:number|null;used_bytes:number|null;available_bytes:number|null;used_percent:number|null}[];network:{interface:string;rx_bytes:number|null;tx_bytes:number|null;rx_bytes_per_second:number|null;tx_bytes_per_second:number|null}[];projects:{id:string;name:string;source:string;state:string;checked_at:number|null;restart_count:number|null;http_status:number|null;latency_ms:number|null}[];errors:string[]}|null}
export interface AttachmentJob {server:string;job_id:string;job_name:string;state:string;updated_at:number}
export interface WebsiteStatus {site_id:string;name:string;kind:string;enabled:boolean;status:string;display_status:string;stale:boolean;component:string;reason_code:string;reason_text:string;observed_at:string|null;last_success_at:string|null;next_expected_at:string|null;stale_after_seconds:number|null;consecutive_failures:number|null;http_status:number|null;latency_ms:number|null;item_count:number|null}
export interface WebsiteIncident {incident_id:string;revision:number;site_id:string;component:string;severity:string;event:string;reason_code:string;reason_text:string;opened_at:string|null;updated_at:string|null}
export interface WebsiteRepair {attempt_id:string;incident_id:string;revision:number;state:string;executor_id:string;message_id:string;turn_id:string;reason_code:string;summary:string;updated_at:string|null;mail_status:string}
export interface SiteOpsView {status:'ok'|'offline'|'invalid'|'unsupported';inventory_revision:number;inventory_total:number;sites:WebsiteStatus[];incidents:WebsiteIncident[];repairs:WebsiteRepair[]}
export type WebsiteDetailField='component'|'last_success_at'|'next_expected_at'|'http_status'|'latency_ms'|'consecutive_failures';
export interface WebsiteTemplate {schema:'notchshare.template.v1';title?:string;reasons?:Record<string,string>;fields?:WebsiteDetailField[]}
export interface WebsiteConnection {schema:'notchshare.website.v1';name:string;endpoint:string;template?:WebsiteTemplate;grant?:string;scopes:('status'|'manual')[]}
export interface WebsitePreview {id:string;name:string;endpoint:string;manual:boolean}
export interface WebsiteFeed extends WebsitePreview {error:string;manualOnline:boolean}
export interface ServerOpsSource {id:string;name:string;online:boolean;allowed:boolean;manualOnline?:boolean;manualEnabled?:boolean;websiteOrigin?:string;reasonLabels?:Record<string,string>;detailFields?:WebsiteDetailField[];site_ops?:SiteOpsView;telemetry?:ServerTelemetry}
export interface ServerOpsView {attentionKey?:string;jobs?:AttachmentJob[];id:'server-ops';enabled:boolean;state:ModuleLifecycle;error:string;servers:ServerOpsSource[];pairs:{id:string;name:string;code:string;expires:number}[];requests:ServerOpsRequest[];total_pending?:number;deferred_count?:number}
export interface ModulesState {siteError?:string;items:ModuleSummary[];views:{'server-ops'?:ServerOpsView};focusRequest:number;urgent:number;error:string;shortcutError:string}
export interface ModulesState {nativeItems?:ModuleSummary[]}
export interface PairCodeRequest {id:string;name:string;previousName?:string|null;expires?:number|null}
export type PairCodeDecision={id:string;accept:boolean};
export interface SiteIssueTarget {server:string;site:string}
export interface CandidateState {pairCodeRequest?:PairCodeRequest|null;verificationOpen?:boolean;interactionHeld?:boolean;websiteFeeds?:WebsiteFeed[]}
export interface CandidateState {websiteVerification?:Record<string,{online:boolean;portal:boolean;imageExpires:number}>}
export interface WebsiteManualTask {source:string;site:string;name:string;kind:'login'|'verification';canOpen:boolean;attention:boolean;at:number}
export interface CandidateState {websiteManualTasks?:WebsiteManualTask[]}
export interface ModuleUIProps {summary:ModuleSummary;view?:ServerOpsView;sdk:CandidateSDK;focusRequest:number;report:(error:string)=>void;standalone?:boolean}
export interface WidgetState {note:string;timer:{deadline:number;remaining:number;completed:boolean};error?:string}
export interface CandidateState {nearbyDevices?:NearbyDevice[];desktop?:DesktopState; widgets?:WidgetState;system?:SystemSample; page?:IslandPage;motion?:{active:boolean;phase:"opening"|"closing"|"idle";id:number};modules?:ModulesState; power?:{supported:boolean;active:boolean;on_battery:boolean;error:string};remote?:RemoteState; sharing?:{peer?:string;participants?:string[];screens?:DesktopTile[];available?:string[];permissions?:MacAccess;keyboard:boolean;clipboard:boolean;side:string;reason:string};kvm?:{enabled:boolean;active:boolean;peer?:string;target?:string;role:string;direction?:string;side:string;error:string}; name:string; id:string; peers:Peer[]; transfers:Transfer[]; pairs:Pair[]; persistent:boolean; expanded:boolean; error:string; updates?:{state:string;version:number;product?:string;available_product?:string;available_version?:number;checked_at?:number;error:string;auto_blocked?:boolean;mirror_version?:number;mirror_error?:string;public_channel?:boolean;github_configured?:boolean;github_error?:string;source?:"github"|"peer"};startup?:{available:boolean;enabled:boolean;error?:string};clipboard?:{enabled:boolean;peer?:string;error:string;sent:number;received:number;ignored:number;peers?:string[];group?:boolean;historyEnabled?:boolean;historyRevision?:number;historyError?:string;persistent?:boolean;locked?:boolean} }
export interface Selection { id:string; files:{name:string;size:number;folder?:boolean}[] }
export type PublicSiteMode = 'http' | 'json';
export type PublicSiteStatus = 'pending' | 'healthy' | 'timeout' | 'auth' | 'abnormal' | 'offline' | 'reported_down' | 'local_offline' | 'interrupted' | 'redirect' | 'cross_host' | 'invalid' | 'stale' | 'blocked';
export interface PublicSiteSample {
  loginRedirect?:boolean;
  status:PublicSiteStatus; code:number; responseMs:number; checked:number; observed:number|null; expires:number|null;
}
export interface PublicSite {
  loginRedirect?:boolean;
  id:string; url:string; mode:PublicSiteMode; status:PublicSiteStatus; checking:boolean;
  checked:number|null; code:number|null; responseMs:number|null; observed:number|null; expires:number|null;
  failures:number; alerted:boolean; lastValid:PublicSiteSample|null;
  event:{kind:'failure'|'unreachable'|'mixed'|'recovered';id:string;at:number;openedAt:number|null}|null;
}
export interface PublicSitesView {storageError:boolean;sites:PublicSite[]}
export interface MonitorItem {
  id:string; label:string; state:'ok'|'warning'|'critical'|'unknown'; value?:string|number; unit?:string; detail?:string;
}
export interface MonitorSnapshot {
  schema:'notchshare.monitor.v1'; title:string; observed_at:string; ttl_seconds:number; items:MonitorItem[];
}
export interface MonitorConnection {
  schema:'notchshare.connection.v1'; transport:'mcp'|'json'; endpoint:string; title?:string;
}
export interface MonitorSource {
  id:string; title:string; endpoint:string; transport:MonitorConnection['transport']; selected:string[];
  snapshot:MonitorSnapshot|null; error:string; stale:boolean; checking:boolean;
}
export interface CandidateState {publicSites?:PublicSitesView;monitorSources?:{sources:MonitorSource[]};monitorSourcesError?:string}
export interface SiteV2Option {id:string;label:string;style?:'primary'|'danger';confirm?:boolean}
export interface SiteV2Task {
  id:string;
  revision:number;
  kind:'approval'|'text'|'captcha';
  title:string;
  body?:string;
  expires_at:string;
  options?:SiteV2Option[];
  input?:{max_length:number};
  refreshable?:boolean;
  needs_image?:boolean;
  result?:string;
  pending?:boolean;
}
export interface SiteV2Source {
  id:string;
  name:string;
  endpoint:string;
  canAct:boolean;
  availability:'online'|'unconfirmed'|'auth';
  diagnostics?:{id:string;name:string;state:string;reason?:string;attention?:string;last_success_at?:string;next_expected_at?:string}[];
  notices:{archived?:boolean;acknowledged?:boolean;related?:number;expiresAt?:number;id:string;kind:'incident'|'recovery';name:string;reason?:string;count?:number;at:number;mutedUntil?:number;action_path?:string}[];
  tasks:SiteV2Task[];
  receipt?:{task_id:string;revision:number;state:string};
}
export interface SiteV2View {
  locked:boolean;
  sources:SiteV2Source[];
  error?:string;
  readOnly?:{online:boolean;total:number;unconfirmed:number;alerts:{kind:'issue'|'login'|'recovered'}[]};
}
export interface SiteV2Preview {
  id:string;
  name:string;
  canAct:boolean;
  status:{id:string;name:string;state:'ok'|'warning'|'error'|'unknown';reason?:string}[];
}
export interface CandidateState {siteV2?:SiteV2View}
export interface MailAlert {
  accountId:string; id:string; subject:string; from:string; date:number; snippet:string; unread:boolean;
}
export interface CandidateState {mailAlerts?:MailAlert[]}
export interface WebhookAlert {id:string; name:string; since:number; at:number; title:string; detail:string; count:number; kind:'recovered'|'issue'|'info'}
export interface CandidateState {webhook?:{secure:boolean;online:boolean;links:Array<{id:string;name:string;online:boolean;receivedAt?:number;verifiedAt?:number}>;alerts?:WebhookAlert[]}}
export interface TailConnection {
  enabled:boolean; installed:boolean; supported:boolean;
  state:'off'|'checking'|'download'|'install'|'login'|'running'|'error';
  error:string;channel:string;
  links:{peer:string;route:'direct'|'relay'|'peer'|'pending'}[];
}
export interface CandidateState {tailscale?:TailConnection}
export interface Response<T> { ok:boolean; result:T; error?:string }
export interface VerificationEntry {key:string;server:string;id:string;revision:number;job:string;attempt:number;sentAt:number;expires:number;image_mime:string;image_base64:string;prompt:string;events:{kind:string;at:number;text:string;truncated:boolean}[]}
export interface VerificationHistory {version:number;entries:VerificationEntry[]}
export interface SshProfile {
  name?:string;location?:string;note?:string;expiresOn?:string;alternate?:string;
  nameEn?:string;locationEn?:string;noteEn?:string;
}
export interface SshCheck {at:number;cpu?:number;ram?:number|null;disk?:number|null;error?:string}
export interface SshHost {
  id:string;host:string;port:number;user:string;sample?:SshSample|null;
  profile?:SshProfile;method?:'key'|'password';keyLabel?:string;temporary?:boolean;
  history?:SshCheck[];checkedAt?:number|null;error?:string;
}
export interface SshSample {at:number;cpu:number;memory:{used:number;total:number};swap:{used:number;total:number};load:number[];uptime:number;disks:{mount:string;used:number;total:number}[];processes:{pid:number;name:string;cpu:number;memory:number}[]}
export interface CandidateState {
  sshOverview?:{host?:string;sample:Pick<SshSample,'at'|'cpu'|'memory'|'disks'>|null;error:string}|null;
}
export interface CandidateSDK {
  websiteChoose:()=>Promise<WebsitePreview|null>;
  websiteConnect:(id:string,manual:boolean)=>Promise<boolean>;
  websiteRemove:(id:string)=>Promise<boolean>;
  websiteManualVerification?:(source:string,site:string)=>Promise<Response<'opened'|'desktop'|'duplicate'>>;
  websiteMuteVerification?:(source:string,site:string)=>Promise<Response<boolean>>;
  sshStatus:{
    view:()=>Promise<Response<{hosts:SshHost[]}>>;
    update?:(id:string,fields:SshProfile)=>Promise<Response<boolean>>;
    refresh?:(id:string)=>Promise<Response<SshSample>>;
    use?:(id:string,action:'command'|'password'|'alternate'|'locate')=>Promise<Response<boolean>>;
    chooseKey:()=>Promise<Response<{keyRef:string;label:string}|null>>;
    releaseKey?:(keyRef:string)=>Promise<Response<boolean>>;
    inspect:(fields:{host:string;port:number;user:string;keyRef?:string;method?:'password';profile?:SshProfile;replaceId?:string})=>Promise<Response<{ticket:string;fingerprint:string;algorithm:string}>>;
    connect:(ticket:string|{ticket:string;password:string;remember:boolean})=>Promise<Response<{id:string;sample:SshSample}>>;
    read:(id:string)=>Promise<Response<SshSample>>;
    remove:(id:string)=>Promise<Response<boolean>>;
  };
  monitorSources?: {
    demo:()=>Promise<Response<MonitorConnection>>;
    preview:(connection:MonitorConnection,token?:string)=>Promise<Response<MonitorSnapshot>>;
    offline:(snapshot:string)=>Promise<Response<MonitorSnapshot>>;
    add:(connection:MonitorConnection,token?:string,selected?:string[])=>Promise<Response<boolean>>;
    refresh:(id:string)=>Promise<Response<boolean>>;
    remove:(id:string)=>Promise<Response<boolean>>;
    select:(id:string,ids:string[])=>Promise<Response<boolean>>;
  };
  publicSites?: {
    add:(url:string, mode:PublicSiteMode)=>Promise<Response<boolean>>;
    remove:(id:string)=>Promise<Response<boolean>>;
    check:(id:string)=>Promise<Response<boolean>>;
  };
  verification?: {
    read:()=>Promise<Response<VerificationHistory>>;
    clear:()=>Promise<Response<boolean>>;
    onChange:(callback:()=>void)=>()=>void;
  };
  models?: {
    status:(checkTrial?:boolean)=>Promise<Response<ModelStatus>>;
    login:()=>Promise<Response<ModelStatus>>;
    cancelLogin:()=>Promise<Response<ModelStatus>>;
    logout:()=>Promise<Response<ModelStatus>>;
    openAccountSite:(provider:'codex'|'claude'|'copilot'|'grok')=>Promise<Response<void>>;
    save:(fields:ModelConnection&{name:string;models:string[]})=>Promise<Response<ModelStatus>>;
    remove:(id:string)=>Promise<Response<ModelStatus>>;
    select:(selection:ModelSelection)=>Promise<Response<ModelStatus>>;
    discover:(fields:ModelConnection)=>Promise<Response<{models:string[]}>>;
    chat:(fields:{id:string;selection:ModelSelection;messages:{role:string;content:string}[];effort:string})=>Promise<Response<{completed:boolean}>>;
    abort:(id:string)=>Promise<Response<boolean>>;
    onEvent:(callback:(event:{id:string;type:'chunk';text:string;reasoning:string})=>void)=>()=>void;
    onUpdate:(callback:(status:ModelStatus)=>void)=>()=>void;
  };
  kimi?: {
    status:()=>Promise<Response<{configured:boolean;secure:boolean;region:string;model:string}>>;
    save:(fields:{key:string;region:string;model:string})=>Promise<Response<{configured:boolean;secure:boolean;region:string;model:string}>>;
    clear:()=>Promise<Response<{configured:boolean;secure:boolean;region:string;model:string}>>;
    test:()=>Promise<Response<{connected:boolean;model:string}>>;
    chat:(fields:{id:string;messages:{role:string;content:string}[];effort:string})=>Promise<Response<{completed:boolean}>>;
    abort:(id:string)=>Promise<Response<boolean>>;
    onEvent:(callback:(event:{id:string;type:'chunk';text:string;reasoning:string})=>void)=>()=>void;
  };
  ready?:()=>Promise<Response<boolean>>;
  action:<T=unknown>(action:string,fields?:Record<string,unknown>)=>Promise<Response<T>>;
  select:()=>Promise<Response<Selection|null>>;
  selectFolders:()=>Promise<Response<Selection|null>>;
  drop:(files:File[])=>Promise<Response<Selection>>;
  send:(peer:string,selection:string)=>Promise<Response<{id:string}>>;
  openInbox:()=>Promise<Response<boolean>>;
  drag:(start:boolean)=>Promise<Response<boolean>>;
  toggle:(expanded:boolean)=>Promise<Response<boolean>>;
  page:(page:IslandPage)=>Promise<Response<boolean>>;
  inputFocus:(focused:boolean)=>Promise<Response<boolean>>;
  todoDeadlineFocus?:(focused:boolean)=>Promise<Response<boolean>>;
  moduleFocus:(focused:boolean)=>Promise<Response<boolean>>;
  onUpdate:(callback:(state:CandidateState)=>void)=>()=>void;
  onNavigate?:(callback:(route:{page?:IslandPage;view?:string;close?:boolean;hold?:boolean;resume?:boolean;activate?:boolean;verification?:'open'|'restore';siteIssue?:SiteIssueTarget;selection?:Selection;dropFailed?:boolean})=>void)=>()=>void;
  quit:()=>Promise<Response<boolean>>;
}
declare global { interface Window {notchCandidate:CandidateSDK} }
export interface NearbyDevice { id: string; name: string }
