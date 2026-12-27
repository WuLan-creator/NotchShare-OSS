use super::*;
use iroh::{EndpointId, TransportAddr};
use socket2::{Domain, Protocol, SockRef, Socket, Type};
use std::{
    collections::{BTreeSet, HashSet},
    io,
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    time::Instant,
};
use tokio::net::UdpSocket;

pub(super) const ALPN: &[u8] = b"notchshare/nearby-pair/1";
const GROUP: Ipv4Addr = Ipv4Addr::new(239, 255, 78, 83);
const PORT: u16 = 47853;
const PERIOD: Duration = Duration::from_secs(3);
const TTL: Duration = Duration::from_secs(12);
const MAX_DEVICES: usize = 64;

#[derive(Serialize, Deserialize)]
struct Announcement {
    // A wire discriminator prevents other apps' multicast traffic becoming candidates.
    service: String,
    id: EndpointId,
    name: String,
    port: u16,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    reply: bool,
}

struct Device {
    name: String,
    routes: BTreeMap<SocketAddr, Instant>,
    last_attempt: Option<Instant>,
}

#[derive(Default)]
pub(super) struct Nearby {
    devices: BTreeMap<EndpointId, Device>,
    active: HashSet<EndpointId>,
}

impl Nearby {
    fn routes(&self, peer: EndpointId) -> Option<EndpointAddr> {
        let device = self.devices.get(&peer)?;
        let addr = EndpointAddr::from_parts(
            peer,
            device
                .routes
                .iter()
                .filter(|(_, seen)| seen.elapsed() < TTL)
                .map(|(route, _)| TransportAddr::Ip(*route)),
        );
        addr.ip_addrs().next()?;
        Some(addr)
    }

    // Both sides can change UDP ports during a simultaneous restart. Discovery
    // supplies short-lived route hints only. Keep the pinned identity and relays.
    pub(super) fn refreshed(&self, mut saved: EndpointAddr) -> EndpointAddr {
        if let Some(live) = self.routes(saved.id) {
            saved.addrs.extend(live.addrs);
        }
        saved
    }

    fn resolve_code(&self, id: &str) -> Result<EndpointAddr> {
        let mut matches = self
            .devices
            .keys()
            .filter(|peer| pairing::device_id(**peer) == id)
            .filter_map(|peer| self.routes(*peer));
        let addr = matches.next().ok_or("pair_code_not_found")?;
        if matches.next().is_some() {
            return Err("pair_code_ambiguous".into());
        }
        Ok(addr)
    }

    fn observe(&mut self, bytes: &[u8], ip: Ipv4Addr, own: EndpointId) {
        let Ok(item) = serde_json::from_slice::<Announcement>(bytes) else {
            return;
        };
        if item.service != "notchshare-nearby/1" || item.id == own || item.port == 0 {
            return;
        }
        let Ok(name) = clean_name(&item.name) else {
            return;
        };
        self.devices.retain(|_, device| {
            device.routes.retain(|_, seen| seen.elapsed() < TTL);
            !device.routes.is_empty()
        });
        if self.devices.len() >= MAX_DEVICES && !self.devices.contains_key(&item.id) {
            return;
        }
        let device = self.devices.entry(item.id).or_insert_with(|| Device {
            name: name.clone(),
            routes: BTreeMap::new(),
            last_attempt: None,
        });
        // Use the datagram's source IP. Never dial an IP or relay named by an announcement.
        let route = SocketAddr::from((ip, item.port));
        if device.routes.len() < 8 || device.routes.contains_key(&route) {
            device.name = name;
            device.routes.insert(route, Instant::now());
        }
    }

    fn available(&self, model: &Model, id: EndpointId) -> bool {
        let peer = id.to_string();
        model.locked_until <= now()
            && !self.active.contains(&id)
            && !model.pairs.values().any(|p| p.peer == peer)
            && self.devices.get(&id).is_some_and(|d| {
                d.routes.values().any(|seen| seen.elapsed() < TTL)
                    && d.last_attempt.is_none_or(|t| t.elapsed() >= PERIOD)
            })
    }

    pub(super) fn list(&self, model: &Model) -> Vec<Value> {
        self.devices
            .iter()
            .filter(|(id, _)| {
                !model.saved.peers.contains_key(&id.to_string()) && self.available(model, **id)
            })
            .map(|(id, d)| json!({"id":id.to_string(),"name":d.name}))
            .collect()
    }
}

#[derive(Clone, Copy)]
struct Scope {
    port: u16,
    loopback: bool,
}

impl Scope {
    fn allows(self, ip: Ipv4Addr) -> bool {
        if self.loopback {
            ip.is_loopback()
        } else {
            ip.is_private() || ip.is_link_local()
        }
    }

    fn interfaces(self, ep: &Endpoint) -> BTreeMap<Ipv4Addr, u16> {
        ep.addr()
            .ip_addrs()
            .filter_map(|addr| match addr {
                SocketAddr::V4(v4) if self.allows(*v4.ip()) => Some((*v4.ip(), v4.port())),
                _ => None,
            })
            .collect()
    }
}

pub(super) fn isolate_test_socket(
    builder: iroh::endpoint::Builder,
) -> Result<iroh::endpoint::Builder> {
    if cfg!(test)
        || (std::env::var("NOTCH_TEST_MODE").as_deref() == Ok("1")
            && std::env::var_os("NOTCH_TEST_NEARBY_PORT").is_some())
    {
        return Ok(builder.clear_ip_transports().bind_addr("127.0.0.1:0")?);
    }
    Ok(builder)
}

pub(super) fn start(core: Arc<Core>) {
    // Unit-test executables have a new path on every build. They must never
    // join a physical network or open the production discovery socket.
    if cfg!(test) {
        return;
    }
    let scope = if std::env::var("NOTCH_TEST_MODE").as_deref() == Ok("1") {
        let Some(port) = std::env::var("NOTCH_TEST_NEARBY_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
        else {
            return;
        };
        Scope {
            port,
            loopback: true,
        }
    } else {
        Scope {
            port: PORT,
            loopback: false,
        }
    };
    tokio::spawn(async move {
        loop {
            if let Ok(socket) = multicast_socket(scope.port) {
                let _ = announce_and_listen(&core, scope, socket).await;
            }
            tokio::time::sleep(PERIOD).await;
        }
    });
}

fn multicast_socket(port: u16) -> io::Result<UdpSocket> {
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    socket.set_reuse_address(true)?;
    socket.bind(&SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, port).into())?;
    socket.set_multicast_ttl_v4(1)?;
    socket.set_nonblocking(true)?;
    UdpSocket::from_std(socket.into())
}

async fn announce_and_listen(core: &Core, scope: Scope, socket: UdpSocket) -> Result<()> {
    let mut joined = BTreeSet::new();
    let mut tick = tokio::time::interval(PERIOD);
    let mut buf = [0u8; 1025];
    let mut replies = BTreeSet::new();
    loop {
        tokio::select! {
            _ = tick.tick() => {
                replies.clear();
                let interfaces = scope.interfaces(&core.ep);
                joined.retain(|ip| {
                    if interfaces.contains_key(ip) { return true }
                    let _ = socket.leave_multicast_v4(GROUP, *ip);
                    false
                });
                for (ip, port) in interfaces {
                    if !joined.contains(&ip) && socket.join_multicast_v4(GROUP, ip).is_ok() {
                        joined.insert(ip);
                    }
                    if !joined.contains(&ip) || SockRef::from(&socket).set_multicast_if_v4(&ip).is_err() { continue }
                    let model = core.model.lock().await;
                    if model.locked_until > now() || model.nearby.active.len() >= 4 { continue }
                    drop(model);
                    let data = serde_json::to_vec(&Announcement {
                        service: "notchshare-nearby/1".into(), id: core.ep.id(), name: core.name.clone(), port, reply:false,
                    })?;
                    let _ = socket.send_to(&data, (GROUP, scope.port)).await;
                }
            }
            received = socket.recv_from(&mut buf) => {
                // Windows can return WSAEMSGSIZE for an oversized datagram.
                let (len, addr) = match received {
                    Err(e) if e.raw_os_error() == Some(10040) => continue,
                    result => result?,
                };
                if let SocketAddr::V4(src) = addr {
                    if len <= 1024 && scope.allows(*src.ip()) {
                        core.model.lock().await.nearby.observe(&buf[..len], *src.ip(), core.ep.id());
                        // Reply over unicast to support networks that deliver multicast in only one direction.
                        // Only answer the fixed discovery port, at most once per source per announcement period.
                        if src.port()==scope.port && replies.len()<MAX_DEVICES && !replies.contains(src.ip()) {
                            if let Ok(item)=serde_json::from_slice::<Announcement>(&buf[..len]) {
                                if !item.reply && item.service=="notchshare-nearby/1" && item.id!=core.ep.id() && item.port!=0 {
                                    if let Some(port)=scope.interfaces(&core.ep).values().next().copied() {
                                        replies.insert(*src.ip());
                                        let data=serde_json::to_vec(&Announcement {
                                            service:"notchshare-nearby/1".into(),id:core.ep.id(),name:core.name.clone(),port,reply:true,
                                        })?;
                                        let _=socket.send_to(&data,src).await;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

impl Core {
    pub(super) async fn connect_pair_code(
        self: &Arc<Self>,
        device_id: &str,
        code: &str,
        add_only: bool,
        replace_peer: Option<&str>,
    ) -> Result<Value> {
        if device_id.len() != 9
            || code.len() != 6
            || !device_id
                .bytes()
                .chain(code.bytes())
                .all(|b| b.is_ascii_digit())
        {
            return Err("pair_code_invalid".into());
        }
        if device_id == pairing::device_id(self.ep.id()) {
            return Err("pair_code_self".into());
        }
        let _slot = self
            .numeric_enrollment
            .try_lock()
            .map_err(|_| "pair_code_busy")?;
        let (addr, plan) = {
            let m = self.model.lock().await;
            let addr = m.nearby.resolve_code(device_id)?;
            let plan = pairing::SwitchPlan::capture(&m, addr.id, add_only)?;
            plan.check_replacement(replace_peer)?;
            (addr, plan)
        };
        // Minimal has no relay or internet address lookup. Only the discovered
        // peer can complete the handshake on this enrollment-only ALPN.
        let dialer = isolate_test_socket(Endpoint::builder(presets::Minimal))?
            .secret_key(self.ep.secret_key().clone())
            .bind()
            .await?;
        let result = async {
            let conn = timeout(
                Duration::from_secs(4),
                dialer.connect(addr.clone(), pairing::CODE_ALPN),
            )
            .await??;
            let current = self.model.lock().await.nearby.resolve_code(device_id)?;
            if current.id != addr.id {
                return Err("pair_code_ambiguous".into());
            }
            let route = code_route(&conn, &current, true)?;
            self.initiate_code(&conn, route, code, plan).await
        }
        .await;
        tokio::spawn(async move {
            dialer.close().await;
        });
        result
    }

    pub(super) async fn accept_lan_code(self: &Arc<Self>, conn: Connection) -> Result<()> {
        let peer = conn.remote_id();
        let addr = timeout(PERIOD + Duration::from_secs(1), async {
            loop {
                if let Some(addr) = self.model.lock().await.nearby.routes(peer) {
                    break addr;
                }
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
        })
        .await?;
        let route = code_route(&conn, &addr, false)?;
        self.accept_code(conn, route).await
    }

    async fn reserve_nearby(&self, peer: EndpointId, incoming: bool) -> Result<EndpointAddr> {
        let mut m = self.model.lock().await;
        // A device that unpaired locally may ask its still-trusting peer to compare codes again.
        if !incoming && m.saved.peers.contains_key(&peer.to_string()) {
            return Err("pair_expired".into());
        }
        if !m.nearby.available(&m, peer) || m.nearby.active.len() >= 4 {
            return Err("pair_expired".into());
        }
        let addr = m.nearby.routes(peer).ok_or("pair_expired")?;
        let device = m.nearby.devices.get_mut(&peer).ok_or("pair_expired")?;
        device.last_attempt = Some(Instant::now());
        m.nearby.active.insert(peer);
        Ok(addr)
    }

    async fn finish_nearby(&self, peer: EndpointId, id: &str, result: Result<()>) {
        let mut m = self.model.lock().await;
        m.pairs.remove(id);
        m.nearby.active.remove(&peer);
        if let Err(error) = result {
            m.pair_error = safe_error(&error.to_string());
            if let Some(d) = m.nearby.devices.get_mut(&peer) {
                d.last_attempt = Some(Instant::now());
            }
        }
    }

    pub(super) async fn join_nearby(self: &Arc<Self>, peer: &str) -> Result<Value> {
        let peer = peer.parse().map_err(|_| "pair_expired")?;
        let addr = self.reserve_nearby(peer, false).await?;
        let id = random_id();
        let task = id.clone();
        let core = self.clone();
        tokio::spawn(async move {
            let result = async {
                // The normal endpoint keeps its reconnect/relay policy. Only this dial is LAN-only.
                let dialer = isolate_test_socket(Endpoint::builder(presets::Minimal))?
                    .secret_key(core.ep.secret_key().clone())
                    .bind()
                    .await?;
                let conn = timeout(Duration::from_secs(8), dialer.connect(addr, ALPN)).await??;
                let result = core.nearby_exchange(conn, &task, true).await;
                dialer.close().await;
                result
            }
            .await;
            core.finish_nearby(peer, &task, result).await;
        });
        Ok(json!({"id":id}))
    }

    pub(super) async fn accept_nearby(&self, conn: Connection) -> Result<()> {
        let peer = conn.remote_id();
        // The other endpoint may have heard our first beacon one interval before we hear theirs.
        let mut retry = tokio::time::interval(Duration::from_millis(150));
        timeout(PERIOD + Duration::from_secs(1), async {
            loop {
                retry.tick().await;
                if self.model.lock().await.nearby.devices.contains_key(&peer) {
                    break;
                }
            }
        })
        .await?;
        let addr = self.reserve_nearby(peer, true).await?;
        let id = random_id();
        let on_link = conn.paths().iter().any(|path| path.is_selected() && matches!(
            path.remote_addr(), TransportAddr::Ip(src) if addr.ip_addrs().any(|seen| seen.ip().to_canonical() == src.ip().to_canonical())
        ));
        let result = if on_link {
            self.nearby_exchange(conn, &id, false).await
        } else {
            Err("not_authorized".into())
        };
        self.finish_nearby(peer, &id, result).await;
        Ok(())
    }

    async fn nearby_exchange(&self, conn: Connection, id: &str, outgoing: bool) -> Result<()> {
        let (send, recv, name, addr) = timeout(Duration::from_secs(8), async {
            let hello = json!({"name":self.name,"addr":self.ep.addr()});
            let (mut send, mut recv) = if outgoing {
                conn.open_bi().await?
            } else {
                conn.accept_bi().await?
            };
            // Opening a QUIC stream is lazy. The dialer must write before the listener accepts.
            if outgoing {
                wire::write(&mut send, &hello).await?;
            }
            let remote = wire::read_limit(&mut recv, 8192).await?;
            let addr: EndpointAddr = serde_json::from_value(remote["addr"].clone())?;
            if addr.id != conn.remote_id() {
                return Err("not_authorized".into());
            }
            let name = clean_name(remote["name"].as_str().ok_or("invalid_name")?)?;
            if !outgoing {
                wire::write(&mut send, &hello).await?;
            }
            Ok::<_, Box<dyn Error + Send + Sync>>((send, recv, name, addr))
        })
        .await??;
        self.model.lock().await.pair_error.clear();
        self.compare(conn, send, recv, id.to_owned(), name, addr)
            .await
    }
}

// The outgoing socket is ephemeral. Its IP must match the peer's fresh
// announcement, which supplies the listening port for subsequent connections.
fn code_route(conn: &Connection, addr: &EndpointAddr, outgoing: bool) -> Result<EndpointAddr> {
    if conn.remote_id() != addr.id {
        return Err("pair_code_unavailable".into());
    }
    for path in conn.paths().iter().filter(|p| p.is_selected()) {
        if let TransportAddr::Ip(src) = path.remote_addr() {
            let routes = addr
                .ip_addrs()
                .filter(|seen| {
                    seen.ip().to_canonical() == src.ip().to_canonical()
                        && (!outgoing || seen.port() == src.port())
                })
                .map(|seen| TransportAddr::Ip(*seen));
            let selected = EndpointAddr::from_parts(addr.id, routes);
            if selected.ip_addrs().next().is_some() {
                return Ok(selected);
            }
        }
    }
    Err("pair_code_unavailable".into())
}
