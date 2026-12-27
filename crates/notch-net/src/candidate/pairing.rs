use super::*;
use iroh::endpoint::{RecvStream, SendStream};
use iroh::EndpointId;
use std::time::Instant;

pub(super) const CODE_ALPN: &[u8] = b"notchshare/pair-code/1";
const GRANT_LIFETIME: Duration = Duration::from_secs(120);
const GUESS_WINDOW: Duration = Duration::from_secs(600);
const MAX_GUESSES: u8 = 3;
const COMMIT_WAIT: Duration = Duration::from_secs(3);
// Leave time within the 140s IPC budget for two stores and peer-scoped revocation.
const APPROVAL_WAIT: Duration = Duration::from_secs(75);
const CLEANUP_WAIT: Duration = Duration::from_secs(18);
const CODE_ERRORS: &[&str] = &[
    "pair_code_invalid",
    "pair_code_self",
    "pair_code_not_found",
    "pair_code_ambiguous",
    "pair_code_expired",
    "pair_code_mismatch",
    "pair_code_locked",
    "pair_code_busy",
    "pair_code_storage",
    "pair_code_unavailable",
    "pair_code_declined",
    "pair_code_changed",
    "pair_code_upgrade_required",
    "pair_code_cleanup",
    "pair_code_uncertain",
];

pub(super) fn code_error(error: &str) -> &'static str {
    CODE_ERRORS
        .iter()
        .copied()
        .find(|e| *e == error)
        .unwrap_or("pair_code_unavailable")
}

/// A public lookup hint, never a trust key. Always bind the result to the full iroh identity.
pub(super) fn device_id(peer: EndpointId) -> String {
    let hash = blake3::derive_key("notchshare device id v1", peer.as_bytes());
    let (prefix, _) = hash.split_at(8);
    let mut bytes = [0; 8];
    bytes.copy_from_slice(prefix);
    let n = u64::from_be_bytes(bytes);
    format!("{:09}", n % 1_000_000_000)
}

struct Grant {
    code: String,
    expires: u64,
    deadline: Instant,
}

// An add request intentionally omits both top-level fields. A previous
// generation of the core must reject it instead of interpreting it as a switch.
pub(super) fn code_fields(msg: &Value) -> Result<(&str, &str, bool, Option<&str>)> {
    let add = msg.get("add");
    if add.is_some()
        && (msg.get("device_id").is_some()
            || msg.get("code").is_some()
            || msg.get("replace_peer").is_some())
    {
        return Err("pair_code_invalid".into());
    }
    let fields = add.unwrap_or(msg);
    Ok((
        fields["device_id"].as_str().ok_or("pair_code_invalid")?,
        fields["code"].as_str().ok_or("pair_code_invalid")?,
        add.is_some(),
        msg.get("replace_peer")
            .map(|value| value.as_str().ok_or("pair_code_invalid"))
            .transpose()?,
    ))
}

const ADD_PROTOCOL: u64 = 2;

pub(super) struct SwitchPlan {
    epoch: u64,
    previous: Option<(String, String)>,
    add_only: bool,
    needs_consent: bool,
}

impl SwitchPlan {
    pub(super) fn capture(m: &Model, peer: EndpointId, add_only: bool) -> Result<Self> {
        Self::from_peers(m.peer_epoch, &m.saved.peers, peer, add_only)
    }
    fn from_peers(
        epoch: u64,
        peers: &BTreeMap<String, Peer>,
        peer: EndpointId,
        add_only: bool,
    ) -> Result<Self> {
        if !add_only && peers.len() > 1 {
            return Err("pair_code_ambiguous".into());
        }
        let other = peers.values().find(|p| p.addr.id != peer);
        Ok(Self {
            epoch,
            previous: other
                .filter(|_| !add_only)
                .map(|p| (p.id.clone(), p.name.clone())),
            add_only,
            // The target still explicitly approves an additional computer.
            // No previous device ID may reach the revocation path in add mode.
            needs_consent: other.is_some(),
        })
    }
    // Reject a stale switch selection before starting any network operation.
    // Older explicit switch callers omit the optional precondition.
    pub(super) fn check_replacement(&self, expected: Option<&str>) -> Result<()> {
        if expected.is_some_and(|id| self.previous.as_ref().map(|p| p.0.as_str()) != Some(id)) {
            return Err("pair_code_changed".into());
        }
        Ok(())
    }
    fn check(&self, m: &Model) -> Result<()> {
        if self.epoch != m.peer_epoch {
            return Err("pair_code_changed".into());
        }
        Ok(())
    }
}

pub(super) struct CodeRequest {
    id: String,
    name: String,
    previous_name: String,
    epoch: u64,
    expires: u64,
    deadline: Instant,
    decision: tokio::sync::oneshot::Sender<bool>,
}

impl CodeRequest {
    fn live(&self, m: &Model) -> bool {
        self.epoch == m.peer_epoch && self.expires > now() && self.deadline > Instant::now()
    }
    pub(super) fn view(&self, m: &Model) -> Option<Value> {
        self.live(m).then(|| {
            json!({"id":self.id,"name":self.name,
            "previousName":self.previous_name,"expires":self.expires})
        })
    }
}

// Neither serializable nor included in Model/status. One guess budget per
// target, independent of the caller, route, code renewal and legacy SAS.
#[derive(Default)]
pub(super) struct CodeGrants {
    current: Option<Grant>,
    failures: u8,
    reset_at: Option<Instant>,
}

impl CodeGrants {
    fn update(&mut self) {
        let clock = Instant::now();
        if self
            .current
            .as_ref()
            .is_some_and(|g| clock >= g.deadline || now() >= g.expires)
        {
            self.current = None;
        }
        if self.reset_at.is_some_and(|at| clock >= at) {
            self.reset_at = None;
            self.failures = 0;
        }
    }

    fn live(&mut self) -> Result<&Grant> {
        self.update();
        if self.failures >= MAX_GUESSES {
            return Err("pair_code_locked".into());
        }
        self.current
            .as_ref()
            .ok_or_else(|| "pair_code_expired".into())
    }

    fn wrong_guess(&mut self) -> &'static str {
        self.failures += 1;
        self.reset_at = Some(Instant::now() + GUESS_WINDOW);
        if self.failures >= MAX_GUESSES {
            self.current = None;
            "pair_code_locked"
        } else {
            "pair_code_mismatch"
        }
    }
}

// Proofs are scoped to this authenticated QUIC handshake and direction.
// The responder releases its proof only after checking the initiator's.
fn proof(conn: &Connection, code: &str, role: &[u8]) -> Result<blake3::Hash> {
    let mut channel = [0; 32];
    conn.export_keying_material(&mut channel, b"notchshare-pair-code-v1", role)
        .map_err(|_| "pair_code_unavailable")?;
    Ok(blake3::keyed_hash(&channel, code.as_bytes()))
}

fn matches_proof(value: &Value, expected: blake3::Hash) -> bool {
    value.as_str().and_then(|v| blake3::Hash::from_hex(v).ok()) == Some(expected)
}

async fn code_reply(recv: &mut RecvStream) -> Result<Value> {
    let msg = wire::read_limit(recv, 1024).await?;
    if let Some(error) = msg["error"].as_str() {
        return Err(code_error(error).into());
    }
    Ok(msg)
}

async fn expect(recv: &mut RecvStream, field: &str) -> Result<()> {
    if code_reply(recv).await?[field] != true {
        return Err("pair_code_unavailable".into());
    }
    Ok(())
}

impl Core {
    pub(super) async fn decide_code(&self, id: &str, accept: bool) -> Result<Value> {
        let mut m = self.model.lock().await;
        let request = m
            .pair_code_request
            .as_ref()
            .filter(|r| r.id == id)
            .ok_or("pair_code_expired")?;
        if !request.live(&m) {
            return Err("pair_code_expired".into());
        }
        let request = m.pair_code_request.take().ok_or("pair_code_expired")?;
        request
            .decision
            .send(accept)
            .map_err(|_| "pair_code_expired")?;
        Ok(json!({"ok":true}))
    }

    async fn confirm_switch(
        &self,
        conn: &Connection,
        streams: (&mut SendStream, &mut RecvStream),
        name: &str,
        plan: &SwitchPlan,
        expires: u64,
        deadline: Instant,
    ) -> Result<()> {
        let (send, recv) = streams;
        if !plan.needs_consent {
            return Ok(());
        }
        let previous_name = plan
            .previous
            .as_ref()
            .map(|(_, name)| name.clone())
            .unwrap_or_default();
        let id = random_id();
        let (decision, mut choice) = tokio::sync::oneshot::channel();
        {
            let mut m = self.model.lock().await;
            plan.check(&m)?;
            if m.pair_code_request.is_some() {
                return Err("pair_code_busy".into());
            }
            m.pair_code_request = Some(CodeRequest {
                id: id.clone(),
                name: name.into(),
                previous_name,
                epoch: plan.epoch,
                expires,
                deadline,
                decision,
            });
        }
        self.desktop_wake.notify_one();
        // No model, grant or trust-store lock during the human decision. Periodic
        // frames keep the QUIC stream live and detect a cancelled initiator.
        let result = async {
            loop {
                if expires <= now() || deadline <= Instant::now() { return Err("pair_code_expired".into()); }
                tokio::select! {
                    decision = &mut choice => return match decision {
                        Ok(true) => Ok(()), Ok(false) => Err("pair_code_declined".into()),
                        Err(_) => Err("pair_code_changed".into()),
                    },
                    _ = conn.closed() => return Err("pair_code_unavailable".into()),
                    _ = tokio::time::sleep_until(deadline.into()) => return Err("pair_code_expired".into()),
                    _ = tokio::time::sleep(Duration::from_secs(2)) => {
                        plan.check(&*self.model.lock().await)?;
                        timeout(COMMIT_WAIT, wire::write(send, &json!({"waiting":true}))).await??;
                        timeout(COMMIT_WAIT, expect(recv, "waitingAck")).await??;
                    }
                }
            }
        }.await;
        let mut m = self.model.lock().await;
        if m.pair_code_request.as_ref().is_some_and(|r| r.id == id) {
            m.pair_code_request = None;
        }
        result
    }
    pub(super) async fn pair_code_view(&self, reveal: bool) -> Result<Value> {
        let mut grants = self.code_grants.lock().await;
        grants.update();
        if reveal && grants.failures >= MAX_GUESSES {
            return Err("pair_code_locked".into());
        }
        if reveal && grants.current.is_none() {
            grants.current = Some(Grant {
                code: format!("{:06}", rand::random_range(0..1_000_000u32)),
                expires: now() + GRANT_LIFETIME.as_secs(),
                deadline: Instant::now() + GRANT_LIFETIME,
            });
        }
        let mut view = json!({"id":device_id(self.ep.id()),"canAdd":true});
        if let Some(grant) = &grants.current {
            view["expires"] = json!(grant.expires);
            if reveal {
                view["code"] = json!(grant.code);
            }
        }
        Ok(view)
    }

    /// The caller resolves the peer locally. No address supplied on this stream
    /// can replace the authenticated identity or the selected enrollment routes.
    pub(super) async fn initiate_code(
        self: &Arc<Self>,
        conn: &Connection,
        addr: EndpointAddr,
        code: &str,
        plan: SwitchPlan,
    ) -> Result<Value> {
        if conn.remote_id() != addr.id || conn.remote_id() == self.ep.id() {
            return Err("pair_code_unavailable".into());
        }
        let peer = addr.id.to_string();
        let (mut send, mut recv, name, switching) = timeout(Duration::from_secs(6), async {
            let (mut send, mut recv) = conn.open_bi().await?;
            // Generation 1 requires switchProtocol=1 before replacing an
            // existing peer. Generation 2 explicitly permits additions only.
            let protocol = if plan.add_only { ADD_PROTOCOL } else { 1 };
            let hello = json!({"name":self.name,"switchProtocol":protocol,"replace":plan.previous.is_some(),
                "proof":proof(conn, code, b"initiator")?.to_hex().as_str()});
            wire::write(&mut send, &hello).await?;
            let reply = code_reply(&mut recv).await?;
            if !matches_proof(&reply["proof"], proof(conn, code, b"target")?) {
                return Err("pair_code_mismatch".into());
            }
            let name = clean_name(reply["name"].as_str().ok_or("pair_code_invalid")?)?;
            let switching = reply["challenge"].is_string();
            if let Some(nonce) = reply["challenge"].as_str() {
                if plan.add_only && reply["addOnly"] != true {
                    return Err("pair_code_upgrade_required".into());
                }
                if nonce.len() != 32 || !nonce.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err("pair_code_invalid".into());
                }
                let ack = proof(conn, code, format!("verified:{nonce}").as_bytes())?;
                wire::write(&mut send, &json!({"verified":ack.to_hex().as_str()})).await?;
            } else if plan.previous.is_some() {
                return Err("pair_code_upgrade_required".into());
            }
            Ok::<_, Box<dyn Error + Send + Sync>>((send, recv, name, switching))
        }).await??;
        if switching {
            timeout(APPROVAL_WAIT + COMMIT_WAIT, async {
                loop {
                    let reply = code_reply(&mut recv).await?;
                    if reply["ready"] == true {
                        return Ok(());
                    }
                    if reply["waiting"] != true {
                        return Err::<(), Box<dyn Error + Send + Sync>>("pair_code_invalid".into());
                    }
                    plan.check(&*self.model.lock().await)?;
                    wire::write(&mut send, &json!({"waitingAck":true})).await?;
                }
            })
            .await
            .map_err(|_| "pair_code_expired")??;
        }

        let _edit = self.peer_edits.lock().await;
        let mut m = self.model.lock().await;
        plan.check(&m)?;
        let previous = self
            .save_pair(&mut m, name, addr)
            .map_err(|_| "pair_code_storage")?;
        let committed: Result<()> = timeout(COMMIT_WAIT, async {
            wire::write(&mut send, &json!({"commit":true})).await?;
            if switching {
                expect(&mut recv, "stored").await?;
            } else {
                expect(&mut recv, "saved").await?;
                send.finish()?;
            }
            Ok(())
        })
        .await
        .unwrap_or_else(|_| Err("pair_code_unavailable".into()));
        if let Err(error) = committed {
            restore_peer(&mut m, peer, previous);
            self.persist(&m).map_err(|_| "pair_code_storage")?;
            return Err(error);
        }
        m.pair_error.clear();
        drop(m);
        if switching {
            let prepared = timeout(CLEANUP_WAIT + COMMIT_WAIT, async {
                tokio::try_join!(self.prepare_switch(&plan), expect(&mut recv, "prepared"))?;
                wire::write(&mut send, &json!({"finalize":true})).await?;
                Ok::<(), Box<dyn Error + Send + Sync>>(())
            })
            .await
            .unwrap_or_else(|_| Err("pair_code_cleanup".into()));
            if let Err(error) = prepared {
                self.rollback_switch(peer, previous).await?;
                return Err(error);
            }
            let _ = send.finish();
            // The target can commit once finalize arrives. Preserve the former peer
            // whenever the target's final state is unknown.
            let committed = timeout(COMMIT_WAIT, wire::read_limit(&mut recv, 1024)).await;
            match committed {
                Ok(Ok(reply)) if reply["saved"] == true => (),
                Ok(Ok(reply)) if reply["error"].is_string() => {
                    self.rollback_switch(peer, previous).await?;
                    return Err(code_error(reply["error"].as_str().unwrap_or_default()).into());
                }
                _ => return Err("pair_code_uncertain".into()),
            }
            self.finish_switch(&plan)
                .await
                .map_err(|_| "pair_code_uncertain")?;
        }
        Ok(json!({"ok":true,"peer":peer}))
    }

    pub(super) async fn accept_code(
        self: &Arc<Self>,
        conn: Connection,
        addr: EndpointAddr,
    ) -> Result<()> {
        if conn.remote_id() != addr.id || conn.remote_id() == self.ep.id() {
            return Err("pair_code_unavailable".into());
        }
        let (mut send, mut recv) = timeout(COMMIT_WAIT, conn.accept_bi()).await??;
        let result: Result<()> = async {
            let hello = timeout(COMMIT_WAIT, wire::read_limit(&mut recv, 1024)).await??;
            let name = clean_name(hello["name"].as_str().ok_or("pair_code_invalid")?)?;
            let _slot = self
                .numeric_enrollment
                .try_lock()
                .map_err(|_| "pair_code_busy")?;
            let nonce = random_id();
            let (target, verified, expires, deadline) = {
                let mut grants = self.code_grants.lock().await;
                let g = grants.live()?;
                if !matches_proof(&hello["proof"], proof(&conn, &g.code, b"initiator")?) {
                    return Err(grants.wrong_guess().into());
                }
                (
                    proof(&conn, &g.code, b"target")?,
                    proof(&conn, &g.code, format!("verified:{nonce}").as_bytes())?,
                    g.expires.min(now() + APPROVAL_WAIT.as_secs()),
                    g.deadline.min(Instant::now() + APPROVAL_WAIT),
                )
            };
            let add_only = hello["switchProtocol"] == ADD_PROTOCOL;
            if add_only && hello["replace"] != false {
                return Err("pair_code_invalid".into());
            }
            let plan = SwitchPlan::capture(&*self.model.lock().await, addr.id, add_only)?;
            let switching = plan.needs_consent || hello["replace"] == true;
            let mut reply = json!({"name":self.name,"proof":target.to_hex().as_str()});
            if switching {
                if !add_only && hello["switchProtocol"] != 1 {
                    return Err("pair_code_upgrade_required".into());
                }
                reply["challenge"] = json!(nonce);
                reply["addOnly"] = json!(add_only);
            }
            wire::write(&mut send, &reply).await?;
            if switching {
                let received = timeout(COMMIT_WAIT, code_reply(&mut recv)).await??;
                if !matches_proof(&received["verified"], verified) {
                    return Err("pair_code_mismatch".into());
                }
                self.confirm_switch(
                    &conn,
                    (&mut send, &mut recv),
                    &name,
                    &plan,
                    expires,
                    deadline,
                )
                .await?;
                plan.check(&*self.model.lock().await)?;
                wire::write(&mut send, &json!({"ready":true})).await?;
            }
            timeout(COMMIT_WAIT, expect(&mut recv, "commit")).await??;
            let _edit = self.peer_edits.lock().await;
            let mut m = self.model.lock().await;
            plan.check(&m)?;
            let mut grants = self.code_grants.lock().await;
            let live = grants.live()?;
            if !matches_proof(&hello["proof"], proof(&conn, &live.code, b"initiator")?) {
                return Err("pair_code_expired".into());
            }
            let peer = addr.id.to_string();
            let previous = self
                .save_pair(&mut m, name, addr)
                .map_err(|_| "pair_code_storage")?;
            if !switching {
                grants.current = None;
            }
            m.pair_error.clear();
            drop(grants);
            drop(m);
            if switching {
                let finalize = async {
                    timeout(COMMIT_WAIT, wire::write(&mut send, &json!({"stored":true}))).await??;
                    self.prepare_switch(&plan).await?;
                    timeout(
                        COMMIT_WAIT,
                        wire::write(&mut send, &json!({"prepared":true})),
                    )
                    .await??;
                    timeout(CLEANUP_WAIT + COMMIT_WAIT, expect(&mut recv, "finalize")).await??;
                    self.finish_switch(&plan).await
                }
                .await;
                if let Err(error) = finalize {
                    self.rollback_switch(peer, previous).await?;
                    return Err(error);
                }
                self.code_grants.lock().await.current = None;
            }
            Ok(())
        }
        .await;
        let reply = match result {
            Ok(()) => json!({"saved":true}),
            Err(error) => json!({"error":code_error(&error.to_string())}),
        };
        wire::write(&mut send, &reply).await?;
        send.finish()?;
        let _ = timeout(COMMIT_WAIT, send.stopped()).await;
        Ok(())
    }

    // Caller holds peer_edits. The previous peer is still present so remote_revoke
    // can address its bound host. Never transfer its unattended grants to the new peer.
    async fn prepare_switch(self: &Arc<Self>, plan: &SwitchPlan) -> Result<()> {
        let Some((old, _)) = &plan.previous else {
            return Ok(());
        };
        timeout(CLEANUP_WAIT, self.remote_revoke(old))
            .await
            .map_err(|_| "pair_code_cleanup")?
            .map_err(|_| "pair_code_cleanup".into())
    }

    async fn rollback_switch(&self, peer: String, previous: Option<Peer>) -> Result<()> {
        let mut m = self.model.lock().await;
        if previous.is_none() {
            return self
                .remove_peer(&mut m, &peer)
                .await
                .map_err(|_| "pair_code_storage".into());
        }
        restore_peer(&mut m, peer, previous);
        self.persist(&m).map_err(|_| "pair_code_storage".into())
    }

    async fn finish_switch(&self, plan: &SwitchPlan) -> Result<()> {
        let Some((old, _)) = &plan.previous else {
            return Ok(());
        };
        {
            let mut m = self.model.lock().await;
            self.remove_peer(&mut m, old)
                .await
                .map_err(|_| "pair_code_cleanup")?;
        }
        self.remote
            .lock()
            .await
            .host_bindings
            .retain(|_, binding| binding.peer != *old);
        self.kvm.lock().await.forget_peer(old);
        Ok(())
    }

    pub(super) async fn remove_peer(&self, m: &mut Model, id: &str) -> Result<()> {
        // Lock in model -> clipboard order, including rollback of provisional peers.
        let mut clipboard = self.clipboard.lock().await;
        let Some(peer) = m.saved.peers.remove(id) else {
            return Ok(());
        };
        if let Err(e) = self.persist(m) {
            m.saved.peers.insert(id.into(), peer);
            return Err(e);
        }
        clipboard.forget_peer(id);
        drop(clipboard);
        m.peer_epoch = m.peer_epoch.wrapping_add(1);
        m.pair_code_request.take();
        let mut offers = Vec::new();
        for task in m
            .tasks
            .values_mut()
            .filter(|t| t.view.peer == id && !terminal(&t.view.state))
        {
            task.view.state = "cancelled".into();
            task.cancel
                .store(true, std::sync::atomic::Ordering::Relaxed);
            task.cancel_notify.notify_one();
            task.decision = Some(false);
            task.notify.notify_one();
            offers.push(task.view.id.clone());
        }
        for id in offers {
            tree::cancel_incoming_offer(m, &id);
        }
        m.connections.retain(|conn| {
            if conn.remote_id().to_string() != id {
                return true;
            }
            conn.close(1u32.into(), b"revoked");
            false
        });
        Ok(())
    }

    pub async fn invite(&self) -> Result<Value> {
        // Binding an Endpoint is earlier than discovering usable local addresses.
        // Do not hand the UI a relay-only snapshot while local discovery is pending.
        let _ = timeout(Duration::from_secs(5), async {
            while self.ep.addr().ip_addrs().next().is_none() {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await;
        let mut m = self.model.lock().await;
        if m.locked_until > now() {
            return Err("pair_locked".into());
        }
        let nonce = random_id();
        m.pair_error.clear();
        let expires = now() + 120;
        m.invitation = Some((nonce.clone(), expires));
        let ticket = json!({"version":1,"addr":self.ep.addr(),"nonce":nonce,"expires":expires,"name":self.name});
        Ok(json!({"ticket":serde_json::to_string(&ticket)?,"expires":expires}))
    }
    pub async fn join(self: &Arc<Self>, ticket: &str) -> Result<Value> {
        if ticket.len() > 8192 {
            return Err("invalid_invitation".into());
        }
        let value: Value = serde_json::from_str(ticket).map_err(|_| "invalid_invitation")?;
        if value["version"] != 1 || value["expires"].as_u64().unwrap_or(0) <= now() {
            return Err("invalid_invitation".into());
        }
        if self.model.lock().await.locked_until > now() {
            return Err("pair_locked".into());
        }
        let addr: EndpointAddr =
            serde_json::from_value(value["addr"].clone()).map_err(|_| "invalid_invitation")?;
        if addr.id == self.ep.id() {
            return Err("invalid_invitation".into());
        }
        let nonce = value["nonce"]
            .as_str()
            .ok_or("invalid_invitation")?
            .to_owned();
        let name = clean_name(value["name"].as_str().ok_or("invalid_name")?)?;
        let id = random_id();
        self.model.lock().await.pair_error.clear();
        let taskid = id.clone();
        let c = self.clone();
        tokio::spawn(async move {
            let result=async{
                let conn=timeout(Duration::from_secs(12),c.ep.connect(addr.clone(),ALPN)).await??;
                if conn.remote_id()!=addr.id{return Err("identity_mismatch".into());}
                c.remember(&conn).await;let listener=c.clone();let listen_conn=conn.clone();tokio::spawn(async move{listener.listen_connection(listen_conn).await;});let (mut send,mut recv)=conn.open_bi().await?;
                wire::write(&mut send,&json!({"kind":"pair","version":1,"nonce":nonce,"name":c.name,"addr":c.ep.addr()})).await?;
                let response=timeout(Duration::from_secs(10),wire::read(&mut recv)).await??;
                if response["ok"]!=true{return Err("pair_rejected".into());}
                c.compare(conn,send,recv,taskid.clone(),name,addr).await
            }.await;
            c.finish_pair(&taskid, result).await;
        });
        Ok(json!({"id":id}))
    }
    pub async fn incoming_pair(
        self: &Arc<Self>,
        conn: Connection,
        mut send: SendStream,
        recv: RecvStream,
        msg: Value,
    ) -> Result<()> {
        if msg["version"] != 1 {
            return Err("protocol_mismatch".into());
        }
        let name = clean_name(msg["name"].as_str().ok_or("invalid_name")?)?;
        let addr: EndpointAddr = serde_json::from_value(msg["addr"].clone())?;
        if addr.id != conn.remote_id() {
            return Err("identity_mismatch".into());
        }
        {
            let mut m = self.model.lock().await;
            if m.locked_until > now() {
                return Err("pair_locked".into());
            }
            match &m.invitation {
                Some((nonce, expires))
                    if *expires > now() && msg["nonce"].as_str() == Some(nonce.as_str()) => {}
                _ => return Err("invalid_invitation".into()),
            }
            if m.pairs.len() >= 4 {
                return Err("pair_locked".into());
            }
            m.invitation = None;
        }
        wire::write(&mut send, &json!({"ok":true})).await?;
        let id = random_id();
        let result = self.compare(conn, send, recv, id.clone(), name, addr).await;
        self.finish_pair(&id, result).await;
        Ok(())
    }
    pub(super) async fn compare(
        &self,
        conn: Connection,
        mut send: SendStream,
        mut recv: RecvStream,
        id: String,
        name: String,
        addr: EndpointAddr,
    ) -> Result<()> {
        let mut exporter = [0u8; 32];
        conn.export_keying_material(&mut exporter, b"notchshare-pair-sas-v1", b"user-identity")
            .map_err(|_| "pair_export_failed")?;
        let code = format!(
            "{:06}",
            u32::from_be_bytes([exporter[0], exporter[1], exporter[2], exporter[3]]) % 1_000_000
        );
        let notify = Arc::new(Notify::new());
        let peer = conn.remote_id().to_string();
        self.model.lock().await.pairs.insert(
            id.clone(),
            Pair {
                id: id.clone(),
                peer: peer.clone(),
                name: name.clone(),
                code,
                expires: now() + 120,
                decision: None,
                notify: notify.clone(),
            },
        );
        self.desktop_wake.notify_one();
        let decision = async {
            loop {
                let wait = notify.notified();
                if let Some(choice) = self
                    .model
                    .lock()
                    .await
                    .pairs
                    .get(&id)
                    .and_then(|p| p.decision)
                {
                    break choice;
                }
                wait.await;
            }
        };
        let local = tokio::select! {
            result=timeout(Duration::from_secs(120),decision)=>result.unwrap_or(false),
            _=conn.closed()=>false
        };
        wire::write(&mut send, &json!({"confirmed":local})).await?;
        send.finish()?;
        if !local {
            conn.close(1u32.into(), b"pair_rejected");
            return Err("pair_rejected".into());
        }
        let remote = timeout(Duration::from_secs(125), wire::read(&mut recv)).await??;
        if !local || remote["confirmed"] != true {
            conn.close(1u32.into(), b"pair_rejected");
            return Err("pair_rejected".into());
        }
        let _edit = self.peer_edits.lock().await;
        let mut m = self.model.lock().await;
        self.save_pair(&mut m, name, addr)?;
        let nearby = conn.alpn() == nearby::ALPN;
        if !nearby {
            m.failures = 0;
        }
        drop(m);
        // A nearby dialer is short-lived. Let the peer receive our confirmation before closing it.
        if nearby {
            let _ = timeout(Duration::from_secs(3), send.stopped()).await;
        }
        Ok(())
    }

    fn save_pair(&self, m: &mut Model, name: String, addr: EndpointAddr) -> Result<Option<Peer>> {
        let peer = addr.id.to_string();
        let previous = m.saved.peers.get(&peer).cloned();
        let device = Peer {
            id: peer.clone(),
            name,
            addr,
            online: true,
            path: "unknown".into(),
            rtt_ms: 0,
            system: None,
            host: previous.as_ref().and_then(|p| p.host.clone()),
        };
        m.saved.peers.insert(peer.clone(), device);
        if let Err(error) = self.persist(m) {
            restore_peer(m, peer, previous);
            return Err(error);
        }
        m.peer_epoch = m.peer_epoch.wrapping_add(1);
        m.pair_code_request.take();
        Ok(previous)
    }
    async fn finish_pair(&self, id: &str, result: Result<()>) {
        let mut m = self.model.lock().await;
        m.pairs.remove(id);
        if let Err(error) = &result {
            m.pair_error = safe_error(&error.to_string());
            m.failures += 1;
            if m.failures >= 3 {
                m.locked_until = now() + 600;
                m.invitation = None;
            }
        }
        // No SAS, invitation, public key, or peer-supplied name in logs.
        if result.is_err() {
            eprintln!("candidate_pair_failed");
        }
    }
}

fn restore_peer(m: &mut Model, peer: String, previous: Option<Peer>) {
    if let Some(previous) = previous {
        m.saved.peers.insert(peer, previous);
    } else {
        m.saved.peers.remove(&peer);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numeric_add_commands_do_not_fit_the_legacy_switch_shape() -> Result<()> {
        let fields = json!({"device_id":"001234567","code":"000010"});
        let add = json!({"add":fields});
        assert!(add.get("device_id").is_none() && add.get("code").is_none());
        assert_eq!(code_fields(&add)?, ("001234567", "000010", true, None));
        assert_eq!(code_fields(&fields)?, ("001234567", "000010", false, None));
        assert!(code_fields(&json!({"add":fields,"device_id":"000000000"})).is_err());
        assert!(code_fields(&json!({"add":fields,"code":"111111"})).is_err());
        assert!(code_fields(&json!({"add":fields,"replace_peer":"peer"})).is_err());
        assert!(code_fields(&json!({"add":null})).is_err());
        assert!(code_fields(&json!({"add":{"device_id":"001234567","code":10}})).is_err());
        Ok(())
    }

    #[test]
    fn numeric_add_never_schedules_revocation_and_preserves_receiver_consent() -> Result<()> {
        let mut peers = BTreeMap::new();
        let peer = SecretKey::from_bytes(&rand::random()).public();
        for n in 0..=3 {
            let add = SwitchPlan::from_peers(19, &peers, peer, true)?;
            assert!(add.add_only);
            assert_eq!(add.epoch, 19);
            assert!(add.previous.is_none());
            assert_eq!(add.needs_consent, n != 0);
            let switch = SwitchPlan::from_peers(19, &peers, peer, false);
            if n > 1 {
                assert!(switch.is_err());
            } else {
                let switch = switch?;
                assert_eq!(switch.previous.is_some(), n == 1);
                assert_eq!(switch.needs_consent, n == 1);
                assert!(switch.check_replacement(Some("stale")).is_err());
                if let Some((id, _)) = &switch.previous {
                    switch.check_replacement(Some(id))?;
                }
            }
            let id = SecretKey::from_bytes(&rand::random()).public();
            peers.insert(
                id.to_string(),
                Peer {
                    id: id.to_string(),
                    name: format!("old {n}"),
                    addr: EndpointAddr::new(id),
                    system: None,
                    online: true,
                    path: "direct".into(),
                    rtt_ms: 1,
                    host: None,
                },
            );
            if n == 0 {
                let same = SwitchPlan::from_peers(20, &peers, id, true)?;
                assert!(!same.needs_consent && same.previous.is_none());
            }
        }
        Ok(())
    }

    #[tokio::test]
    async fn lost_final_confirmation_keeps_the_former_local_pairing() -> Result<()> {
        let root = std::env::temp_dir().join(format!("notch-pair-switch-{}", random_id()));
        let core = Core::start(
            root.clone(),
            "fixture".into(),
            rand::random(),
            "fixture".into(),
            true,
        )
        .await?;
        // Isolate the fixture from active VPN, Wi-Fi and IPv6 route changes.
        let target = Endpoint::builder(presets::Minimal)
            .clear_ip_transports()
            .bind_addr("127.0.0.1:0")?
            .alpns(vec![CODE_ALPN.to_vec()])
            .bind()
            .await?;
        let former = SecretKey::from_bytes(&rand::random()).public();
        let target_addr = target.addr();
        let plan = {
            let mut model = core.model.lock().await;
            core.save_pair(
                &mut model,
                "former device".into(),
                EndpointAddr::new(former),
            )?;
            SwitchPlan::capture(&model, target.id(), false)?
        };
        let code = "000000";
        let result = timeout(Duration::from_secs(15), async {
            let emulate_target = async {
                let conn = target
                    .accept()
                    .await
                    .ok_or("fixture_connection_missing")?
                    .await?;
                let (mut send, mut recv) = conn.accept_bi().await?;
                let _ = code_reply(&mut recv).await?;
                let challenge = random_id();
                wire::write(
                    &mut send,
                    &json!({"name":"target fixture","challenge":challenge,
                    "proof":proof(&conn, code, b"target")?.to_hex().as_str()}),
                )
                .await?;
                let verified = proof(&conn, code, format!("verified:{challenge}").as_bytes())?;
                assert!(matches_proof(
                    &code_reply(&mut recv).await?["verified"],
                    verified
                ));
                wire::write(&mut send, &json!({"ready":true})).await?;
                expect(&mut recv, "commit").await?;
                wire::write(&mut send, &json!({"stored":true})).await?;
                wire::write(&mut send, &json!({"prepared":true})).await?;
                expect(&mut recv, "finalize").await?;
                conn.close(1u32.into(), b"fixture dropped final confirmation");
                Ok::<(), Box<dyn Error + Send + Sync>>(())
            };
            let enroll = async {
                let conn = core.ep.connect(target_addr.clone(), CODE_ALPN).await?;
                core.initiate_code(&conn, target_addr, code, plan).await
            };
            let (emulated, enrolled) = tokio::join!(emulate_target, enroll);
            emulated?;
            assert!(matches!(enrolled, Err(error) if error.to_string() == "pair_code_uncertain"));
            let saved: Saved = serde_json::from_slice(&fs::read(root.join("state.json"))?)?;
            assert!(saved.peers.contains_key(&former.to_string()));
            assert!(saved.peers.contains_key(&target.id().to_string()));
            Ok::<(), Box<dyn Error + Send + Sync>>(())
        })
        .await;
        core.ep.close().await;
        target.close().await;
        drop(core);
        fs::remove_dir_all(root)?;
        result?
    }
}
