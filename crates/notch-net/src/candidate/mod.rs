//! Candidate file path. Separate identity, storage, IPC and ALPN from M0/v2.
mod clipboard;
mod connection;
mod desktop_layout;
mod files;
mod host_integration;
mod ipc;
mod kvm;
mod nearby;
mod pairing;
mod remote;
mod system_metrics;
mod tree;
mod updates;
pub(crate) mod wire;
use iroh::{
    endpoint::{presets, Connection, QuicTransportConfig},
    Endpoint, EndpointAddr, SecretKey,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    error::Error,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::{Mutex, Notify, Semaphore},
    time::timeout,
};
pub type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;
const ALPN: &[u8] = b"notchshare/candidate/1";
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |v| v.as_secs())
}
pub fn random_id() -> String {
    rand::random::<[u8; 16]>()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Peer {
    #[serde(skip)]
    pub system: Option<Value>,
    pub id: String,
    pub name: String,
    pub addr: EndpointAddr,
    #[serde(default)]
    pub online: bool,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub rtt_ms: u64,
    // Stored separately so v22 rollback cannot discard an unknown field.
    #[serde(skip)]
    pub host: Option<host_integration::HostPeer>,
}
impl Peer {
    fn view(&self) -> Value {
        json!({"id":self.id,"name":self.name,"addr":self.addr,"online":self.online,"path":self.path,"rtt_ms":self.rtt_ms,"host":self.host,"system":self.system})
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Transfer {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destination: Option<PathBuf>,
    #[serde(default)]
    pub resumable: bool,
    #[serde(default)]
    pub item_count: u64,
    #[serde(default)]
    pub resumed_bytes: u64,
    pub id: String,
    pub peer: String,
    pub direction: String,
    pub names: Vec<String>,
    pub total: u64,
    pub done: u64,
    pub state: String,
    pub error: String,
    pub updated: u64,
}
pub struct Task {
    pub cancel_notify: Arc<Notify>,
    pub cancel: Arc<std::sync::atomic::AtomicBool>,
    pub view: Transfer,
    pub decision: Option<bool>,
    pub notify: Arc<Notify>,
    pub connection: Option<Connection>,
}
pub struct Pair {
    pub id: String,
    pub peer: String,
    pub name: String,
    pub code: String,
    pub expires: u64,
    pub decision: Option<bool>,
    pub notify: Arc<Notify>,
}
#[derive(Default, Serialize, Deserialize)]
pub struct Saved {
    #[serde(default)]
    peers: BTreeMap<String, Peer>,
    #[serde(default)]
    history: Vec<Transfer>,
}
pub struct Model {
    pair_code_request: Option<pairing::CodeRequest>,
    peer_epoch: u64,
    nearby: nearby::Nearby,
    pub partial_jobs: BTreeMap<String, (String, PathBuf)>,
    tree_offers: BTreeMap<String, tree::IncomingOffer>,
    pub staging_locks: BTreeMap<String, Arc<Semaphore>>,
    pub last_lease: std::time::Instant,
    pub pair_error: String,
    pub saved: Saved,
    pub tasks: BTreeMap<String, Task>,
    pub pairs: BTreeMap<String, Pair>,
    pub invitation: Option<(String, u64)>,
    pub failures: u32,
    pub locked_until: u64,
    pub connections: Vec<Connection>,
}
pub struct Core {
    numeric_enrollment: Mutex<()>,
    peer_edits: Mutex<()>,
    code_grants: Mutex<pairing::CodeGrants>,
    pub system: Mutex<Option<Value>>,
    pub modules: Option<notch_modules::Registry>,
    pub module_error: String,
    pub remote: Mutex<remote::Remote>,
    pub kvm: Mutex<kvm::Kvm>,
    /// Coalescing wakeups only, never carries clipboard or input contents.
    desktop_wake: Notify,
    pub kvm_send: Semaphore,
    pub clipboard: Mutex<clipboard::Clipboard>,
    pub clipboard_send: Semaphore,
    pub clipboard_receive: Semaphore,
    _instance_lock: fs::File,
    pub ep: Endpoint,
    pub model: Mutex<Model>,
    pub root: PathBuf,
    pub inbox: PathBuf,
    pub name: String,
    pub token: String,
    pub slots: Semaphore,
}
impl Core {
    pub async fn start(
        root: PathBuf,
        name: String,
        key: [u8; 32],
        token: String,
        direct: bool,
    ) -> Result<Arc<Self>> {
        private_dir(&root)?;
        let mut options = fs::OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let instance_lock = options.open(root.join("core.lock"))?;
        instance_lock
            .try_lock()
            .map_err(|_| "core_already_running")?;
        let inbox = root.join("Inbox");
        private_dir(&inbox)?;
        let file = root.join("state.json");
        let mut saved: Saved = if file.exists() {
            serde_json::from_slice(&fs::read(file)?)?
        } else {
            Saved::default()
        };
        let host_storage_error = host_integration::load_bindings(&root, &mut saved);
        for p in saved.peers.values_mut() {
            p.online = false;
            p.path.clear();
            p.system = None;
            if let Some(h) = p.host.as_mut() {
                h.online = false;
                h.path.clear();
            }
        }
        for t in &mut saved.history {
            if !terminal(&t.state) {
                t.state = "failed".into();
                t.error = "interrupted_restart".into();
            }
        }
        let builder = if direct {
            Endpoint::builder(presets::Minimal)
        } else {
            Endpoint::builder(presets::N0)
        };
        let mut builder = builder
            .secret_key(SecretKey::from_bytes(&key))
            .path_selector(Arc::new(kvm::LanPathSelector))
            .alpns(vec![
                ALPN.to_vec(),
                nearby::ALPN.to_vec(),
                pairing::CODE_ALPN.to_vec(),
            ]);
        // Real UOS M0 evidence: segmentation offload stalls reverse large streams.
        if cfg!(target_os = "linux") {
            builder = builder.transport_config(
                QuicTransportConfig::builder()
                    .enable_segmentation_offload(false)
                    .build(),
            );
        }
        let ep = nearby::isolate_test_socket(builder)?.bind().await?;
        let module_result = (|| -> Result<notch_modules::Registry> {
            let mut modules = notch_modules::Registry::new(root.join("modules"))?;
            crate::module_registry::register(&mut modules, ep.clone(), clean_name(&name)?)?;
            Ok(modules)
        })();
        let (modules, module_error) = match module_result {
            Ok(registry) => (Some(registry), String::new()),
            Err(_) => (None, "module_storage".into()),
        };
        let core = Arc::new(Self {
            numeric_enrollment: Mutex::new(()),
            peer_edits: Mutex::new(()),
            code_grants: Mutex::new(pairing::CodeGrants::default()),
            modules,
            module_error,
            remote: Mutex::new(remote::Remote::load(&root)?),
            kvm: Mutex::new(kvm::Kvm::default()),
            desktop_wake: Notify::new(),
            kvm_send: Semaphore::new(1),
            system: Mutex::new(None),
            clipboard: Mutex::new(clipboard::Clipboard::default()),
            clipboard_send: Semaphore::new(1),
            clipboard_receive: Semaphore::new(clipboard::MAX_PEERS),
            _instance_lock: instance_lock,
            ep,
            model: Mutex::new(Model {
                pair_code_request: None,
                peer_epoch: 0,
                nearby: nearby::Nearby::default(),
                partial_jobs: BTreeMap::new(),
                tree_offers: BTreeMap::new(),
                staging_locks: BTreeMap::new(),
                last_lease: std::time::Instant::now(),
                pair_error: host_storage_error,
                saved,
                tasks: BTreeMap::new(),
                pairs: BTreeMap::new(),
                invitation: None,
                failures: 0,
                locked_until: 0,
                connections: vec![],
            }),
            root,
            inbox,
            name: clean_name(&name)?,
            token,
            slots: Semaphore::new(3),
        });
        let c = core.clone();
        if let Some(modules) = &core.modules {
            modules.start().await;
        }
        tokio::spawn(async move {
            c.accept_loop().await;
        });
        let c = core.clone();
        tokio::spawn(async move {
            c.heartbeats().await;
        });
        nearby::start(core.clone());
        Ok(core)
    }
    async fn accept_loop(self: Arc<Self>) {
        let limit = Arc::new(Semaphore::new(8));
        let nearby_limit = Arc::new(Semaphore::new(4));
        while let Some(incoming) = self.ep.accept().await {
            let permit = match limit.clone().try_acquire_owned() {
                Ok(p) => p,
                Err(_) => {
                    incoming.refuse();
                    continue;
                }
            };
            let c = self.clone();
            let nearby_limit = nearby_limit.clone();
            tokio::spawn(async move {
                let _permit = permit;
                if let Ok(Ok(conn)) = timeout(Duration::from_secs(10), incoming).await {
                    if conn.alpn() == nearby::ALPN || conn.alpn() == pairing::CODE_ALPN {
                        drop(_permit);
                        if let Ok(_nearby_permit) = nearby_limit.try_acquire_owned() {
                            if conn.alpn() == pairing::CODE_ALPN {
                                let _ = c.accept_lan_code(conn).await;
                            } else {
                                let _ = c.accept_nearby(conn).await;
                            }
                        }
                        return;
                    }
                    c.remember(&conn).await;
                    c.listen_connection(conn).await;
                }
            });
        }
    }
    pub async fn remember(&self, conn: &Connection) {
        let mut m = self.model.lock().await;
        m.connections.retain(|c| c.close_reason().is_none());
        m.connections.push(conn.clone());
    }
    pub async fn connect(self: &Arc<Self>, peer: &str) -> Result<Connection> {
        let addr =
            {
                let m = self.model.lock().await;
                let saved = m.saved.peers.get(peer).ok_or("not_authorized")?;
                if saved.addr.id.to_string() != peer {
                    return Err("identity_mismatch".into());
                }
                if let Some(conn) = m.connections.iter().rev().find(|conn| {
                    conn.remote_id().to_string() == peer && conn.close_reason().is_none()
                }) {
                    return Ok(conn.clone());
                }
                m.nearby.refreshed(saved.addr.clone())
            };
        let conn = timeout(Duration::from_secs(8), self.ep.connect(addr, ALPN)).await??;
        if conn.remote_id().to_string() != peer {
            return Err("identity_mismatch".into());
        }
        self.remember(&conn).await;
        let c = self.clone();
        let incoming = conn.clone();
        tokio::spawn(async move {
            c.listen_connection(incoming).await;
        });
        Ok(conn)
    }
    async fn heartbeats(self: Arc<Self>) {
        loop {
            let peers: Vec<(String, bool)> = self
                .model
                .lock()
                .await
                .saved
                .peers
                .iter()
                .map(|(id, p)| (id.clone(), p.host.is_some()))
                .collect();
            for (peer, has_host) in peers {
                if has_host {
                    let c = self.clone();
                    let p = peer.clone();
                    tokio::spawn(async move {
                        c.probe_host(&p).await;
                    });
                }
                let c = self.clone();
                tokio::spawn(async move {
                    let result = async {
                        let conn = c.connect(&peer).await?;
                        let started = std::time::Instant::now();
                        let (mut send, mut recv) = conn.open_bi().await?;
                        wire::write(
                            &mut send,
                            &json!({"kind":"ping","version":1,"addr":c.ep.addr()}),
                        )
                        .await?;
                        send.finish()?;
                        let msg = timeout(Duration::from_secs(4), wire::read(&mut recv)).await??;
                        if msg["ok"] != true {
                            return Err("heartbeat_rejected".into());
                        }
                        let path = conn
                            .paths()
                            .iter()
                            .find(|p| p.is_selected())
                            .map(|p| {
                                if p.is_ip() {
                                    "direct"
                                } else if p.is_relay() {
                                    "relay"
                                } else {
                                    "unknown"
                                }
                            })
                            .unwrap_or("unknown")
                            .to_owned();
                        let addr: EndpointAddr = serde_json::from_value(msg["addr"].clone())?;
                        let elapsed = started.elapsed().as_millis() as u64;

                        let system =
                            system_metrics::validate(&msg["system"])
                                .ok()
                                .map(|mut sample| {
                                    sample["received_at"] = json!(now());
                                    sample
                                });
                        let input = kvm::lan(&conn)
                            .then(|| desktop_layout::InputStatus::received(&msg["input"]))
                            .flatten();
                        Ok::<_, Box<dyn Error + Send + Sync>>((path, elapsed, addr, system, input))
                    }
                    .await;
                    let mut m = c.model.lock().await;
                    if let Some(p) = m.saved.peers.get_mut(&peer) {
                        p.online = result.is_ok();
                        if let Ok((path, rtt, addr, system, input)) = result {
                            c.kvm.lock().await.observe(&peer, input);
                            p.system = system;
                            if addr.id.to_string() == peer {
                                p.addr = addr;
                            }
                            p.path = path;
                            p.rtt_ms = rtt;
                        } else {
                            p.path.clear();
                            p.system = None;
                            c.kvm.lock().await.observe(&peer, None);
                        }
                    }
                });
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    }
    pub async fn rpc(self: &Arc<Self>, msg: Value) -> Result<Value> {
        if msg["token"].as_str() != Some(&self.token) {
            return Err("ipc_not_authorized".into());
        }
        self.model.lock().await.last_lease = std::time::Instant::now();
        let action = msg["action"].as_str().ok_or("unknown_action")?;
        match action {
            "module_list" | "module_view" | "module_action" | "module_config" => {
                match &self.modules {
                    Some(modules) => modules.rpc(&msg).await,
                    None => {
                        if action == "module_list" {
                            Ok(
                                json!({"modules":[{"id":"server-ops","title":"服务器与网站运维","state":"failed","enabled":false,"error":self.module_error,"permissions":[],"priority":95}]}),
                            )
                        } else {
                            Err("module_storage".into())
                        }
                    }
                }
            }
            "host_status" | "host_bind" | "host_bind_confirm" | "host_bind_reject" => {
                self.host_rpc(msg.clone()).await
            }
            "remote_desktop_host"
            | "remote_stream_host"
            | "remote_end_desktop"
            | "remote_host"
            | "remote_status"
            | "remote_decide"
            | "remote_revoke"
            | "remote_connect"
            | "remote_stop" => self.remote_rpc(msg.clone()).await,
            "kvm_ready" | "kvm_offer_poll" | "kvm_offer_resolve" | "kvm_request"
            | "kvm_stop_peer" | "kvm_lan" | "kvm_local" | "kvm_layout" | "kvm_sync"
            | "kvm_motion" | "kvm_routes" | "kvm_config" | "kvm_poll" | "kvm_begin"
            | "kvm_frame" | "kvm_end" => self.kvm_rpc(msg.clone()).await,
            "clip_config" | "clip_begin" | "clip_chunk" | "clip_commit" | "clip_peek"
            | "clip_read" | "clip_ack" => self.clipboard_rpc(msg.clone()).await,
            "test_receipt" if std::env::var("NOTCH_TEST_MODE").as_deref() == Ok("1") => {
                self.probe_receipt(&msg).await
            }
            "test_disconnect" if std::env::var("NOTCH_TEST_MODE").as_deref() == Ok("1") => {
                let m = self.model.lock().await;
                for conn in &m.connections {
                    conn.close(99u32.into(), b"owned_test_disconnect");
                }
                Ok(json!({"ok":true}))
            }
            "system_publish" => {
                let mut sample = system_metrics::validate(&msg["sample"])?;
                sample["received_at"] = json!(now());
                *self.system.lock().await = Some(sample);
                Ok(json!({"ok":true}))
            }
            "desktop_wait" => {
                let wake = timeout(Duration::from_secs(10), self.desktop_wake.notified()).await;
                Ok(json!({"changed": wake.is_ok()}))
            }
            "status" => {
                let input = self.kvm.lock().await.feedback.clone();
                let m = self.model.lock().await;
                let peers = m
                    .saved
                    .peers
                    .values()
                    .map(|p| {
                        let mut v = p.view();
                        if let Some(info) = input.get(&p.id) {
                            v["input"] = json!(info);
                        }
                        v
                    })
                    .collect::<Vec<_>>();
                Ok(
                    json!({"version":1,"desktopWake":true,"error":m.pair_error,"name":self.name,"id":self.ep.id().to_string(),"addr":self.ep.addr(),"inbox":self.inbox,"nearbyDevices":m.nearby.list(&m),
                "pairCodeRequest":m.pair_code_request.as_ref().and_then(|r|r.view(&m)),
                "peers":peers,"transfers":m.saved.history.iter().filter(|t|!m.tasks.contains_key(&t.id)).chain(m.tasks.values().map(|t|&t.view)).rev().take(100).collect::<Vec<_>>(),
                "pairs":m.pairs.values().filter(|p|p.expires>now()).map(|p|json!({"id":p.id,"peer":p.peer,"name":p.name,"code":p.code,"expires":p.expires,"confirmed":p.decision==Some(true)})).collect::<Vec<_>>()}),
                )
            }
            "invite" => self.invite().await,
            "pair_code_view" => self.pair_code_view(false).await,
            "pair_code_reveal" => self.pair_code_view(true).await,
            "pair_code_decide" => {
                self.decide_code(
                    msg["id"].as_str().ok_or("pair_code_invalid")?,
                    msg["accept"].as_bool().ok_or("pair_code_invalid")?,
                )
                .await
            }
            "pair_code_connect" => {
                let (device_id, code, add_only, replace_peer) = pairing::code_fields(&msg)?;
                self.connect_pair_code(device_id, code, add_only, replace_peer)
                    .await
                    .map_err(|e| pairing::code_error(&e.to_string()).into())
            }
            "pair_nearby" => {
                self.join_nearby(msg["peer"].as_str().ok_or("pair_expired")?)
                    .await
            }
            "join" => {
                let ticket = msg["ticket"].as_str().ok_or("invalid_invitation")?;
                self.join(ticket).await
            }
            "confirm_pair" => {
                let id = msg["id"].as_str().ok_or("pair_missing")?;
                let mut m = self.model.lock().await;
                let p = m.pairs.get_mut(id).ok_or("pair_expired")?;
                if p.expires <= now() {
                    return Err("pair_expired".into());
                }
                p.decision = Some(msg["accept"] == true);
                p.notify.notify_one();
                Ok(json!({"ok":true}))
            }
            "send" => self.offer(&msg).await,
            "update_manifest" => self.get_update(&msg).await,
            "update_download" => self.download_update(&msg).await,
            "decide" => {
                let destination = if msg["accept"] == true && msg["destination"].is_string() {
                    let path =
                        PathBuf::from(msg["destination"].as_str().ok_or("receive_directory")?);
                    if !path.is_absolute() || !path.is_dir() {
                        return Err("receive_directory".into());
                    }
                    let path = fs::canonicalize(path).map_err(|_| "receive_directory")?;
                    #[cfg(windows)]
                    let path = {
                        let s = path.to_string_lossy();
                        if let Some(p) = s.strip_prefix(r"\\?\UNC\") {
                            PathBuf::from(format!(r"\\{p}"))
                        } else if let Some(p) = s.strip_prefix(r"\\?\") {
                            PathBuf::from(p)
                        } else {
                            path
                        }
                    };
                    let probe = path.join(format!(".notch-check-{}", random_id()));
                    fs::OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(&probe)
                        .map_err(|_| "receive_directory")?;
                    fs::remove_file(probe).map_err(|_| "receive_directory")?;
                    Some(path)
                } else {
                    None
                };
                let mut m = self.model.lock().await;
                let id = msg["id"].as_str().ok_or("task_missing")?;
                if self.decide_tree(&mut m, id, msg["accept"] == true, destination.clone())? {
                    return Ok(json!({"ok":true}));
                }
                let t = m.tasks.get_mut(id).ok_or("task_missing")?;
                if t.view.state != "offered" || t.view.direction != "receive" {
                    return Err("invalid_task_state".into());
                }
                t.decision = Some(msg["accept"] == true);
                t.view.destination = destination;
                t.notify.notify_one();
                Ok(json!({"ok":true}))
            }
            "cancel" | "pause" => {
                let id = msg["id"].as_str().ok_or("task_missing")?;
                let mut m = self.model.lock().await;
                let t = m.tasks.get_mut(id).ok_or("task_missing")?;
                if action == "pause" && !t.view.resumable {
                    return Err("peer_version_old".into());
                }
                t.view.state = if action == "pause" {
                    "paused"
                } else {
                    "cancelled"
                }
                .into();
                t.cancel.store(true, std::sync::atomic::Ordering::Relaxed);
                t.cancel_notify.notify_one();
                t.decision = Some(false);
                t.notify.notify_one();
                let peer = t.view.peer.clone();
                let outgoing = t.view.direction == "send";
                let remote_id = if outgoing {
                    Some(id.to_owned())
                } else {
                    if action == "cancel" {
                        tree::cancel_incoming_offer(&mut m, id);
                    }
                    m.partial_jobs
                        .iter()
                        .find(|(_, v)| v.0 == id)
                        .and_then(|(key, _)| key.rsplit('/').next().map(str::to_owned))
                };
                drop(m);
                if let Some(remote_id) = remote_id {
                    let c = self.clone();
                    let pause = action == "pause";
                    tokio::spawn(async move {
                        if c.send_stop(&peer, &remote_id, pause).await.is_err() {
                            eprintln!("candidate_stop_delivery_failed");
                        }
                    });
                }
                Ok(json!({"ok":true}))
            }
            "revoke" => {
                let _edit = self.peer_edits.lock().await;
                self.kvm_rpc(json!({"action":"kvm_config","enabled":false}))
                    .await?;
                let id = msg["peer"].as_str().ok_or("peer_missing")?;
                self.clipboard.lock().await.forget_peer(id);
                self.remote_revoke(id).await?;
                let mut m = self.model.lock().await;
                self.remove_peer(&mut m, id).await?;
                Ok(json!({"ok":true}))
            }
            "diagnostic" => {
                let m = self.model.lock().await;
                Ok(
                    json!({"version":1,"platform":std::env::consts::OS,"peer_count":m.saved.peers.len(),"task_count":m.tasks.len(),"remote":"not_qualified","kvm":"not_qualified","resume":true,"production_updates":false}),
                )
            }
            _ => Err("unknown_action".into()),
        }
    }
    pub fn persist(&self, m: &Model) -> Result<()> {
        let data = serde_json::to_vec(&m.saved)?;
        atomic_write(&self.root.join("state.json"), &data)
    }
    pub async fn progress(&self, id: &str, done: u64, state: &str) {
        let mut m = self.model.lock().await;
        if let Some(t) = m.tasks.get_mut(id) {
            if !matches!(t.view.state.as_str(), "cancelled" | "paused") {
                t.view.done = done;
                t.view.state = state.into();
                t.view.updated = now();
            }
        }
    }
    pub async fn finish_task(&self, id: &str, result: Result<()>) {
        let mut m = self.model.lock().await;
        if let Some(mut t) = m.tasks.remove(id) {
            if !matches!(t.view.state.as_str(), "cancelled" | "paused") {
                t.view.state = if result.is_ok() {
                    "completed"
                } else {
                    "failed"
                }
                .into();
            }
            if let Err(e) = result {
                t.view.error = safe_error(&e.to_string());
            }
            if t.view.state == "failed" && t.view.error == "peer_declined" {
                t.view.state = "declined".into();
            }
            if matches!(t.view.state.as_str(), "paused" | "declined") {
                t.view.error.clear();
            }
            t.view.updated = now();
            // Each network attempt for a tree transfer keeps the same local ID.
            m.saved.history.retain(|old| old.id != t.view.id);
            m.saved.history.push(t.view);
            if m.saved.history.len() > 100 {
                m.saved.history.remove(0);
            }
            if self.persist(&m).is_err() {
                eprintln!("candidate_state_save_failed");
            }
            self.desktop_wake.notify_one();
        }
    }
    pub async fn serve(self: Arc<Self>, path: String) -> Result<()> {
        let core = self.clone();
        let lease = async move {
            let mut tick = std::time::Instant::now();
            loop {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let now = std::time::Instant::now();
                // Resume both application and core after a suspended scheduler.
                // A long system pause is not proof that the owning UI exited.
                if now.duration_since(tick) > Duration::from_secs(15) {
                    core.model.lock().await.last_lease = now;
                }
                tick = now;
                if core.model.lock().await.last_lease.elapsed() > Duration::from_secs(45) {
                    break;
                }
            }
        };
        tokio::select! {result=ipc::serve(self.clone(),path)=>result,_=lease=>{self.ep.close().await;Ok(())}}
    }
}
pub fn terminal(s: &str) -> bool {
    matches!(
        s,
        "completed" | "failed" | "cancelled" | "declined" | "expired" | "paused"
    )
}
pub fn safe_error(s: &str) -> String {
    if s.starts_with("pair_code_") {
        return pairing::code_error(s).to_string();
    }
    let codes = [
        "host_unavailable",
        "host_reply_invalid",
        "host_identity_invalid",
        "host_local_required",
        "host_binding_invalid",
        "host_binding_expired",
        "host_binding_waiting",
        "host_binding_storage",
        "host_busy",
        "host_policy_failed",
        "host_request_invalid",
        "remote_busy",
        "remote_engine_unsupported",
        "remote_declined",
        "remote_expired",
        "remote_not_allowed",
        "remote_host_unavailable",
        "remote_certificate",
        "receive_directory",
        "kvm_network_quality",
        "kvm_paused",
        "kvm_limit",
        "kvm_session",
        "kvm_busy",
        "kvm_timeout",
        "kvm_superseded",
        "kvm_lan_required",
        "peer_declined",
        "request_expired",
        "cancelled",
        "source_changed",
        "hash_mismatch",
        "not_authorized",
        "invalid_name",
        "too_many_files",
        "file_limit",
        "empty_selection",
        "symlink_rejected",
        "ipc_not_authorized",
        "pair_expired",
        "pair_rejected",
        "pair_locked",
        "invalid_invitation",
        "protocol_mismatch",
        "update_connect_failed",
        "update_manifest_timeout",
        "update_manifest_read_failed",
        "update_size_mismatch",
        "update_read_timeout",
        "update_stream_reset",
        "invalid_update",
        "peer_version_old",
        "duplicate_path",
        "no_space",
        "message_limit",
        "core_already_running",
        "file_write_failed",
        "name_conflict_limit",
        "receive_filesystem_unsupported",
        "invalid_task_state",
        "task_missing",
        "clipboard_paused",
        "clipboard_limit",
        "clipboard_missing",
        "clipboard_format",
        "clipboard_clock_limit",
        "clipboard_timeout",
        "clipboard_busy",
    ];
    codes
        .iter()
        .find(|code| s == **code)
        .copied()
        .unwrap_or("connection_or_io_failed")
        .to_owned()
}
pub fn clean_name(s: &str) -> Result<String> {
    let s = s.trim();
    if s.is_empty() || s.len() > 100 || s.chars().any(char::is_control) {
        return Err("invalid_name".into());
    }
    Ok(s.to_owned())
}
pub fn private_dir(path: &Path) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if path.exists() && fs::symlink_metadata(path)?.file_attributes() & 0x400 != 0 {
            return Err("symlink_rejected".into());
        }
    }
    if path.exists() && (fs::symlink_metadata(path)?.file_type().is_symlink() || !path.is_dir()) {
        return Err("symlink_rejected".into());
    }
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}
pub fn atomic_write(path: &Path, data: &[u8]) -> Result<()> {
    let temp = path.with_extension(format!("{}.tmp", random_id()));
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let result = (|| {
        let mut f = options.open(&temp)?;
        f.write_all(data)?;
        f.sync_all()?;
        drop(f);
        // std::fs::rename replaces an existing regular file on both targets.
        fs::rename(&temp, path)?;
        Ok(())
    })();
    if temp.exists() {
        let _ = fs::remove_file(temp);
    }
    result
}
