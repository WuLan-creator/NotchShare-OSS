'use strict'
;(() => {
  window.mountStudioDock = (host,views) => {
    if (!host?.onDock || !views?.length) return
    const view=views[0], strip=view.querySelector('.strip')
    let state, shared, capsule, stopRotation
    const update=()=>{
      if (!shared || !state) return
      const m=shared.model(state)
      strip.dataset.quality=m.quality
      strip.setAttribute('aria-description',capsule?m.summary:m.latency)
      capsule?.render(m)
    }
    function sync(){
      if (!state) return
      const side=state.dock==='left'||state.dock==='right'
      const visible=side&&view.classList.contains('small')
      if (visible&&shared) capsule??=shared.mountCapsule(strip)
      if (!visible&&capsule) { capsule.remove(); capsule=null }
      if (capsule&&state.servers.length>1) {
        stopRotation??=shared.subscribeRotation(update)
      } else if (stopRotation) {
        stopRotation()
        stopRotation=null
      }
      update()
    }
    // A live snapshot can precede the first main-process placement message.
    // Bootstrap with the renderer's display and update it on monitor changes.
    const screenWidth=width=>{
      if (Number.isSafeInteger(width)&&width>0) view.style.setProperty('--ns-work-width',width+'px')
    }
    screenWidth(window.screen.availWidth)
    host.onDock(value=>{
      state=value
      view.dataset.dock=state.dock
      screenWidth(value.workWidth)
      if(value.workHeight>0)view.style.setProperty('--ns-work-height',value.workHeight+'px')
      view.dataset.autoHide=String(state.autoHide)
      view.dataset.reduce=String(state.reduce)
      view.dataset.economy=String(state.economy)
      sync()
    })
    // Arm the listener before asking the window for its initial placement.
    // This handshake also runs after an isolated renderer reload.
    host.dockReady()
    new MutationObserver(sync).observe(view,{attributes:true,attributeFilter:['class']})
    host.onResume?.(sync)
    import('./dock-model.mjs').then(module=>{shared=module;sync()})
  }
})()
