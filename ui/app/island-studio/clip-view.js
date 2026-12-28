'use strict'
;(() => {
  const art = {
    trash:'M4 7h16m-11 0V4h6v3M6 7l1 13h10l1-13m-8 4v5m4-5v5',
    image:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm-2 12 5-5 4 4 3-3 6 6M17 8a1 1 0 1 0-2 0 1 1 0 1 0 2 0',
    copy:'M10 9h8q2 0 2 2v8q0 2-2 2h-8q-2 0-2-2v-8q0-2 2-2Zm-6 6V5q0-2 2-2h9',
    board:'M9 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 3h6v4H9zM8 12h8m-8 4h5',
    close:'M6 6l12 12M18 6 6 18', right:'m10 6 6 6-6 6', done:'M5 12l5 5 9-10',
    time:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
    local:'M12 3 4 6v5q0 6 8 10 8-4 8-10V6ZM8 11l3 3 5-5'
  }
  const glyph = key => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+art[key]+'"/></svg>'
  const pad = n => String(n).padStart(2,'0')
  function when(at,msg) {
    const date = new Date(at)
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const prefix = date >= today ? '' : date >= today.setDate(today.getDate()-1) ?
      msg.yesterday+' ' : (date.getMonth()+1)+'/'+date.getDate()+' '
    return prefix+pad(date.getHours())+':'+pad(date.getMinutes())
  }
  const size = bytes => bytes < 1024 ? bytes+' B' : bytes < 1048576 ?
    Math.round(bytes/1024)+' KB' : (bytes/1048576).toFixed(1)+' MB'
  function examples(msg) {
    const now = Date.now()
    return [
      {source:msg.self, at:now-120000, mime:'text/plain', preview:msg.sample1},
      {source:'Mac', at:now-1500000, mime:'image/png', bytes:856064},
      {source:'UOS', at:now-86400000, mime:'text/plain', preview:msg.sample2}
    ]
  }

  const escapeHTML = value => String(value).replace(/[&<>"']/g, c => '&#'+c.charCodeAt(0)+';')
  window.mountClipView = ({el, api, icon=glyph, esc=escapeHTML, resize=()=>{}, t, showName=true}) => {
    let msg=t.clipWords
    let visible = false, confirming = false, busy = false, revision = 0
    let page = 0, pages = 1, total = 0
    let rows = [], mode = '', notice = '', failure = '', copied = null, status = '', historyOff = false
    let preview = null, scrollBefore = 0, delayedCopy, pendingImage, observer, decoder, drawing = false
    const jobs = new Map()
    el.classList.add('clip-view')
    el.hidden = true

    function release(canvas) {
      jobs.delete(canvas)
      canvas.hidden = true
      canvas.width = canvas.height = 0
    }
    function cancelCopy() {
      clearTimeout(delayedCopy)
      pendingImage = null
    }
    function clearImages() {
      observer?.disconnect()
      observer = null
      decoder?.close()
      decoder = null
      jobs.clear()
      el.querySelectorAll('canvas').forEach(release)
    }

    // One decode at a time. A job loses ownership when scrolled away, replaced
    // or collapsed, including while the encrypted record is being read.
    async function drawImages() {
      if (drawing) return
      drawing = true
      try {
        while (jobs.size) {
          const [canvas, job] = jobs.entries().next().value
          const current = () => visible && jobs.get(canvas) === job && canvas.isConnected
          let frame, error
          try {
            if (!current()) continue
            const reply = await api.image(job.id, job.mode)
            if (!current()) continue
            error = reply?.error
            const {png, width, height} = reply?.result || {}
            if (!png || !Number.isInteger(width) || !Number.isInteger(height) ||
                width < 1 || height < 1 || width > 736 || height > 480) throw Error()
            // WebCodecs decodes an in-memory buffer. No files, Blob URLs or img-src permission.
            decoder = new ImageDecoder({type:'image/png', data:png})
            frame = (await decoder.decode({frameIndex:0})).image
            if (!current()) continue
            canvas.width = width
            canvas.height = height
            canvas.getContext('2d').drawImage(frame, 0, 0, width, height)
            canvas.hidden = false
            if (job.mode === 'large') el.querySelector('.clip-image-state').hidden = true
          } catch {
            if (current() && job.mode === 'large') {
              el.querySelector('.clip-image-state').textContent =
                error === 'clipboard_image_limit' ? msg.tooLarge : msg.unavailable
            }
          } finally {
            frame?.close()
            decoder?.close()
            decoder = null
            if (jobs.get(canvas) === job) jobs.delete(canvas)
          }
        }
      } finally { drawing = false }
    }
    function thumbnails(list) {
      if (!api?.image || !list?.querySelector('.clip-thumb')) return
      observer = new IntersectionObserver((entries, owner) => {
        if (owner !== observer) return
        for (const entry of entries) {
          const canvas = entry.target.querySelector('.clip-thumb')
          const row = rows[canvas.closest('[data-clip-row]').dataset.clipRow]
          if (!entry.isIntersecting || !entry.intersectionRatio) release(canvas)
          else if (row && canvas.hidden) jobs.set(canvas, {id:row.id, mode:'thumb'})
        }
        void drawImages()
      }, {root:list, threshold:0.01})
      list.querySelectorAll('.clip-thumb').forEach(canvas => observer.observe(canvas.parentElement))
    }

    function openImage(row) {
      if (!visible || !api?.image || busy || preview || row?.mime !== 'image/png') return
      cancelCopy()
      clearImages()
      confirming = false
      preview = row.id
      scrollBefore = el.querySelector('.clip-list').scrollTop
      el.innerHTML = '<section class="clip-sheet clip-preview" aria-label="'+msg.preview+'">'+
        '<div class="clip-tools top-shelf"><span>'+glyph('image')+'<bdi>'+esc(row.source)+'</bdi> · '+when(row.at,msg)+'</span>'+
        '<button type="button" data-clip-action="close-image" aria-label="'+msg.closeImage+'">'+icon('close')+'</button></div>'+
        '<div class="clip-stage list-scroll"><canvas class="clip-large" width="0" height="0" role="img" aria-label="'+msg.preview+'" hidden></canvas>'+
        '<span class="clip-image-state" role="status">'+msg.loadingImage+'</span></div></section>'
      el.querySelector('button').focus({preventScroll:true})
      resize()
      jobs.set(el.querySelector('.clip-large'), {id:row.id, mode:'large'})
      void drawImages()
    }
    function closeImage() {
      if (!preview) return
      const id = preview
      preview = null
      paint({action:'copy', id, index:0})
      const list = el.querySelector('.clip-list')
      if (list) list.scrollTop = scrollBefore
      scrollBefore = 0
    }

    function rowHTML(row, i) {
      const image = row.mime === 'image/png'
      const active = api && copied === row.id
      const title = image ? msg.image+' · '+size(row.bytes) : row.preview || msg.blank
      const type = image ? glyph('image')+(api?.image ?
        '<canvas class="clip-thumb" width="0" height="0" hidden aria-hidden="true"></canvas>' : '') :
        '<span aria-hidden="true">Aa</span>'
      const disabled = api ? '' : ' disabled'
      // Only the numeric position is present in the DOM. The host supplies a bounded preview.
      return '<li class="clip-row row'+(active?' clip-copied':'')+'" data-clip-row="'+i+'">'+
        '<button type="button" class="clip-pick" data-clip-action="copy"'+disabled+
          ' title="'+(!api ? msg.demoHint : image ? msg.imageHint : msg.copy)+'"'+
          (image && api ? ' aria-keyshortcuts="ArrowRight"' : '')+'>'+
          '<span class="clip-type'+(image?' clip-image':'')+'">'+type+'</span>'+
          '<span class="clip-body"><bdi>'+esc(title)+'</bdi>'+
            '<span class="clip-origin"><bdi>'+esc(row.source)+'</bdi><time>'+when(row.at,msg)+'</time></span></span>'+
          '<span class="clip-copy-icon">'+(active ? icon('done') : glyph('copy'))+'</span></button>'+
        '<button type="button" class="clip-delete" data-clip-action="remove"'+disabled+
          ' title="'+msg.remove+'" aria-label="'+msg.remove+' '+(i+1)+'">'+icon('close')+'</button></li>'
    }

    function syncStatus(data) {
      const syncing = data.enabled && data.error !== 'clipboard_paused'
      const problem = [...new Set([data.historyError, data.error]
        .filter(key=>key && !['clipboard_paused','peer_missing'].includes(key))
        .map(key=>Object.hasOwn(msg.problems,key) ? msg.problems[key] : key===data.historyError ? msg.readError : msg.syncError))].join(' · ')
      const peers = syncing && Array.isArray(data.peers) ? data.peers.map((peer,i) => {
        const name = showName ? esc(String(peer?.name || msg.source).slice(0, 64)) : msg.peer+' '+(i+1)
        const online = peer?.online === true
        return '<span class="clip-peer'+(online?' clip-online':'')+'"><bdi title="'+name+'">'+name+'</bdi>'+
          '<span>'+(online?msg.online:msg.offline)+'</span></span>'
      }).join('') : ''
      const summary = (historyOff ? msg.recordOff : msg.recordOn)+' · '+
        (!syncing ? msg.paused : !peers ? msg.noPeers : data.group ? msg.group : msg.pair)
      return '<div class="clip-status" role="status"><span>'+summary+'</span>'+
        (peers ? '<div class="clip-peers">'+peers+'</div>' : '')+
        (problem ? '<span class="clip-problem">'+problem+'</span>' : '')+'</div>'
    }

    function paint(focus) {
      if (!visible) return
      if (preview && rows.some(row => row.id === preview)) return
      preview = null
      if (pendingImage && !rows.some(row => row.id === pendingImage)) cancelCopy()
      clearImages()
      const scroll = el.querySelector('.clip-list')?.scrollTop || 0
      const pager = pages > 1 ? '<div class="clip-pages">'+
        '<button type="button" data-clip-action="prev" aria-label="'+msg.prev+'"'+(page ? '' : ' disabled')+'>'+icon('right')+'</button>'+
        '<span>'+(page+1)+' / '+pages+'</span>'+
        '<button type="button" data-clip-action="next" aria-label="'+msg.next+'"'+(page+1<pages ? '' : ' disabled')+'>'+icon('right')+'</button></div>' : ''
      const header = confirming ?
        '<span>'+msg.confirm+'</span><button type="button" data-clip-action="cancel">'+msg.cancel+'</button>'+
        '<button type="button" class="clip-confirm" data-clip-action="confirm">'+msg.yes+'</button>' :
        '<span>'+icon('time')+msg.recent+' · '+(api ? total : rows.length)+((api ? total : rows.length)===1?msg.oneUnit:msg.units)+'</span>'+pager+
        (!api ? '<b>'+msg.demo+'</b>' : rows.length ?
          '<button type="button" data-clip-action="clear">'+glyph('trash')+msg.clear+'</button>' : '')
      const content = failure ?
        '<div class="clip-empty list-scroll">'+glyph('board')+failure+'<button type="button" data-clip-action="retry">'+msg.retry+'</button></div>' :
        rows.length ? '<ul class="clip-list list-scroll" aria-label="'+msg.list+'">'+rows.map(rowHTML).join('')+'</ul>' :
          '<div class="clip-empty list-scroll">'+glyph('board')+msg.empty+'<small>'+(historyOff?msg.pausedHint:msg.emptyHint)+'</small></div>'
      const hint = !api ? msg.demoHint : notice || (rows.some(row => row.mime==='image/png') ? msg.viewHint : '')
      el.innerHTML = '<div class="clip-sheet platter"><div class="clip-tools top-shelf">'+header+'</div>'+status+content+'</div>'+
        (failure ? '' : '<div class="clip-foot bottom-shelf"><span>'+icon(mode===msg.secure || !api?'local':'time')+mode+'</span>'+
        '<span role="status" class="'+(notice?'clip-result':'')+'">'+hint+'</span></div>')
      const list = el.querySelector('.clip-list')
      if (list) list.scrollTop = scroll
      thumbnails(list)
      if (focus) {
        const selector = '[data-clip-action="'+focus.action+'"]'
        const row = focus.id ? rows.findIndex(item => item.id === focus.id) : -1
        const target = Number.isInteger(focus.index) ?
          list?.children[row < 0 ? Math.min(focus.index, rows.length-1) : row]?.querySelector(selector) :
          el.querySelector(selector)
        target?.focus({preventScroll:true})
      }
      resize()
    }

    function focusKey() {
      const current = document.activeElement
      if (!el.contains(current) || !current.dataset.clipAction) return
      const action = current.dataset.clipAction
      const index = Number(current.closest('[data-clip-row]')?.dataset.clipRow)
      return {action, index, id:rows[index]?.id}
    }

    async function reload(destination=page) {
      if (!visible || busy || !api) return
      const ticket = ++revision
      let response
      try { response = await api.list(destination) } catch { /* No IPC details in the UI. */ }
      if (!visible || ticket !== revision) return
      const locked = response?.error==='clipboard_locked' || response?.result?.locked
      const data = locked || response?.error ? null : response?.result
      const focus = focusKey()
      confirming = false
      failure = locked ? msg.locked : Array.isArray(data?.rows) ? '' : msg.readError
      page = data?.page ?? 0
      pages = data?.pages ?? 1
      total = data?.total ?? data?.rows?.length ?? 0
      rows = failure ? [] : data.rows.slice(0, 24).map(item => ({
        id:item.id, mime:item.mime, at:Number(item.at), bytes:Number(item.bytes),
        source:String(item.origin==='self'?msg.self:item.origin==='removed'?msg.removedPeer:showName?item.source || msg.source:msg.peer).slice(0, 64),
        preview:item.mime === 'text/plain' ? String(item.preview || '').slice(0, 96) : ''
      }))
      mode = failure ? '' : data.persistent ? msg.secure : msg.temporary
      historyOff = data?.historyEnabled === false
      status = failure ? '' : syncStatus(data)
      paint(focus)
    }

    async function act(action, id) {
      if (busy || !visible || !api) return
      if (action === 'next' || action === 'prev') {
        const list = el.querySelector('.clip-list')
        if (list) list.scrollTop=0
        notice = ''
        return reload(Math.min(pages-1,Math.max(0,page+(action==='next'?1:-1))))
      }
      if (action === 'retry') { notice = ''; return reload() }
      if (action === 'clear' || action === 'cancel') {
        confirming = action === 'clear'
        paint({action:confirming ? 'cancel' : 'clear'})
        return
      }
      const clear = action === 'confirm' && confirming
      if (!clear && (!id || !['copy','remove'].includes(action))) return
      const ticket = ++revision
      confirming = false
      busy = true
      el.setAttribute('aria-busy','true')
      let ok = false
      try {
        const response = clear ? await api.clear() : await api[action](id)
        ok = response?.result === true && !response.error
      } catch { /* Show a local message and request fresh rows. */ }
      if (!visible || revision !== ticket) return
      busy = false
      el.removeAttribute('aria-busy')
      copied = ok && action === 'copy' ? id : null
      notice = ok ? clear ? msg.cleared : copied ? msg.copied : msg.removed :
        clear ? msg.clearError : action === 'copy' ? msg.copyError : msg.removeError
      await reload()
    }

    el.addEventListener('click', e => {
      const button = e.target.closest('[data-clip-action]')
      if (!button || button.disabled) return
      const previous = pendingImage
      cancelCopy()
      if (button.dataset.clipAction === 'close-image') return closeImage()
      const i = button.closest('[data-clip-row]')?.dataset.clipRow
      const row = rows[i]
      if (button.dataset.clipAction === 'copy' && row?.mime === 'image/png' && e.detail > 0) {
        // restore() also shares a copy with authorised peers. Never fire it on
        // the first half of a double-click used to inspect an image.
        if (e.detail > 1 || previous === row.id) return openImage(row)
        pendingImage = row.id
        delayedCopy = setTimeout(() => {
          pendingImage = null
          if (visible && !preview && rows.some(item => item.id === row.id)) void act('copy', row.id)
        }, 550)
        return
      }
      void act(button.dataset.clipAction, row?.id)
    })
    el.addEventListener('dblclick', e => {
      const button = e.target.closest('.clip-pick')
      if (button && !button.disabled) openImage(rows[button.closest('[data-clip-row]').dataset.clipRow])
    })
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape' && (preview || confirming)) {
        e.preventDefault()
        e.stopPropagation()
        if (preview) closeImage()
        else void act('cancel')
      } else if (e.key === 'ArrowRight' && e.target.closest('.clip-pick')) {
        const row = rows[e.target.closest('[data-clip-row]').dataset.clipRow]
        if (row?.mime === 'image/png') {
          e.preventDefault()
          openImage(row)
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const row = e.target.closest('[data-clip-row]')
        if (!row) return
        e.preventDefault()
        const next = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling
        next?.querySelector('.clip-pick').focus()
      }
    })
    api?.onChanged?.(locked => {
      if (!visible) return
      // A lock event must also interrupt pending copies and image decoding.
      if (locked===true) {
        view.hide()
        visible = true
        el.hidden = false
        failure = msg.locked
        paint()
      } else if (!busy) void reload()
    })
    const view = {
      language(words) { view.hide(); msg=words },
      show() {
        if (visible) return
        visible = true
        el.hidden = false
        if (!api) {
          mode = msg.demoMode
          rows = examples(msg)
          paint()
          return
        }
        el.innerHTML = '<div class="clip-sheet clip-empty" role="status">'+msg.loading+'</div>'
        resize()
        return reload()
      },
      hide() {
        if (!visible) return
        ++revision
        cancelCopy()
        clearImages()
        preview = null
        scrollBefore = 0
        visible = confirming = busy = historyOff = false
        rows = []
        page = total = 0
        pages = 1
        copied = null
        mode = notice = failure = status = ''
        el.hidden = true
        el.removeAttribute('aria-busy')
        el.replaceChildren()
      }
    }
    // Lock and suspend must purge previews even if a drag delays shell collapse.
    if (api) window.studio?.onCollapse?.(view.hide)
    return view
  }
})()
