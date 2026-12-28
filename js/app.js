/*
 * OBS-web-plus main script: connection handling, navbar controls, and wiring up
 * the components (scenes, preview, mixer, ...) once connected.
 */
(function ($) {
  'use strict'

  var obs = ObsWeb.obs
  var sendCommand = ObsWeb.sendCommand
  var parseObsConnectionDetails = ObsWeb.parseObsConnectionDetails

  // ------------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------------

  var connected = false
  var errorMessage = ''
  var heartbeat = {}
  var heartbeatInterval = null
  var heartbeatBusy = false
  var imageFormat = 'jpg'
  var scenes = []

  var isStudioMode = false
  var isVirtualCamActive = false
  var isReplaying = false
  var editable = false
  var isSceneOnTop = !!window.localStorage.getItem('isSceneOnTop')
  var isIconMode = !!window.localStorage.getItem('isIconMode')
  var isProgramItemsPanelOpen = false
  var isPreviewItemsPanelOpen = false
  var replayError = ''
  var isSaveReplay = false
  var isSaveReplayDisabled = false

  // Stream connection quality, derived from GetStreamStatus polled every
  // heartbeat. outputBytes is cumulative, so the bitrate is our own
  // delta-over-time. Congestion mirrors OBS's own status bar smoothing: snap
  // up immediately on a spike, decay gradually, so the indicator doesn't
  // flicker between colours every second.
  var lastStreamBytes = 0
  var lastStreamBytesTime = 0
  var streamKbps = 0
  var streamCongestion = 0

  // Components, created on connect and destroyed on disconnect
  var sceneSwitcher = null
  var preview = null
  var mixer = null
  var programPanel = null
  var previewPanel = null
  var profileSelect = null
  var collectionSelect = null
  var sourceSwitchers = []
  var switcherKey = ''

  var $host = $('#host')
  var $password = $('#password')

  // ------------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------------

  function formatTime (ms) {
    var secs = Math.round(ms / 1000)
    var hours = Math.floor(secs / 3600)
    secs -= hours * 3600
    var mins = Math.floor(secs / 60)
    secs -= mins * 60
    var pad = function (n) { return (n < 10 ? '0' : '') + n }
    return hours > 0 ? hours + ':' + pad(mins) + ':' + pad(secs) : pad(mins) + ':' + pad(secs)
  }

  function setVariant ($btn, variant, light) {
    $btn.attr('class', 'btn is-' + variant + (light ? ' is-light' : ''))
  }

  // ------------------------------------------------------------------------
  // Navbar
  // ------------------------------------------------------------------------

  function updateStreamHealth (streaming) {
    var now = performance.now()
    if (!streaming || !streaming.outputActive) {
      lastStreamBytes = 0
      lastStreamBytesTime = 0
      streamKbps = 0
      streamCongestion = 0
      return
    }
    if (lastStreamBytesTime > 0 && streaming.outputBytes >= lastStreamBytes) {
      var deltaSeconds = (now - lastStreamBytesTime) / 1000
      if (deltaSeconds > 0) streamKbps = ((streaming.outputBytes - lastStreamBytes) * 8) / deltaSeconds / 1000
    }
    lastStreamBytes = streaming.outputBytes
    lastStreamBytesTime = now

    var congestion = typeof streaming.outputCongestion === 'number' ? streaming.outputCongestion : 0
    streamCongestion = Math.min(1, Math.max(congestion, (congestion + streamCongestion) * 0.5))
  }

  // Redraws every navbar control from the state variables above.
  function updateNav () {
    var c = connected
    var stats = heartbeat.stats
    var streaming = heartbeat.streaming
    var recording = heartbeat.recording
    var streamActive = !!(streaming && streaming.outputActive)
    var recActive = !!(recording && recording.outputActive)

    // Navbar status only while reconnecting; on the login screen the message
    // is shown inline on the card instead.
    $('#status-msg').prop('hidden', c || !sessionActive).text(errorMessage || 'Disconnected')
    var loginMessage = !sessionActive && errorMessage && errorMessage !== 'Disconnected' ? errorMessage : ''
    $('#login-message').prop('hidden', !loginMessage).text(loginMessage)
    $('#stats').prop('hidden', !c).text(stats
      ? Math.round(stats.activeFps) + ' fps, ' + Math.round(stats.cpuUsage) + '% CPU, ' +
        stats.renderSkippedFrames + ' skipped frames'
      : 'Connected')

    // Stream
    $('#stream-stop').prop('hidden', !(c && streamActive))
      .find('.js-time').text(streamActive ? formatTime(streaming.outputDuration) : '')
    $('#stream-health').prop('hidden', !(c && streamActive))
    $('#stream-start').prop('hidden', !(c && !streamActive))
    if (streamActive) {
      var health = streamCongestion <= 0.3333 ? 'success' : streamCongestion <= 0.6667 ? 'warning' : 'danger'
      var dropped = streaming.outputTotalFrames
        ? (streaming.outputSkippedFrames / streaming.outputTotalFrames) * 100
        : 0
      setVariant($('#stream-health'), health, true)
      $('#stream-health').find('.js-text')
        .text(Math.round(streamKbps) + ' kbps · ' + dropped.toFixed(1) + '% dropped')
    }

    // Recording
    var paused = recActive && recording.outputPaused
    $('#rec-resume').prop('hidden', !(c && recActive && paused))
    $('#rec-pause').prop('hidden', !(c && recActive && !paused))
    $('#rec-stop').prop('hidden', !(c && recActive))
      .find('.js-time').text(recActive ? formatTime(recording.outputDuration) : '')
    $('#rec-start').prop('hidden', !(c && !recActive))

    // Virtual camera
    $('#vcam-stop').prop('hidden', !(c && isVirtualCamActive))
    $('#vcam-start').prop('hidden', !(c && !isVirtualCamActive))

    // Studio Mode needs at least two scenes to be meaningful, but stays
    // visible while it's on so it can always be turned back off.
    $('#btn-studio').prop('hidden', !(c && (scenes.length > 1 || isStudioMode)))
    setVariant($('#btn-studio'), 'link', !isStudioMode)
    $('#btn-preview-items').prop('hidden', !(c && isStudioMode))
    setVariant($('#btn-preview-items'), 'success', !isPreviewItemsPanelOpen)
    $('#btn-program-items').prop('hidden', !c)
    setVariant($('#btn-program-items'), 'danger', !isProgramItemsPanelOpen)

    $('#btn-scene-top').prop('hidden', !c)
    setVariant($('#btn-scene-top'), 'link', !isSceneOnTop)
    $('#btn-edit').prop('hidden', !c)
    setVariant($('#btn-edit'), 'link', !editable)
    Icons.set($('#btn-edit .icon'), editable ? 'edit-outline' : 'edit')
    $('#btn-icon-mode').prop('hidden', !c)
    setVariant($('#btn-icon-mode'), 'link', !isIconMode)
    Icons.set($('#btn-icon-mode .icon'), isIconMode ? 'badge-outline' : 'badge')

    $('#btn-replay').prop('hidden', !c)
    setVariant($('#btn-replay'), replayError ? 'danger' : 'link', !isReplaying)
    $('#btn-replay .js-text').text(replayError)
    Icons.set($('#btn-replay .icon'), isReplaying ? 'replay-active' : 'replay')
    $('#btn-save-replay').prop('hidden', !c)
    setVariant($('#btn-save-replay'), 'link', !isSaveReplay)
    Icons.set($('#btn-save-replay .icon'), isSaveReplay ? 'check' : 'save')

    $('#profile-select, #collection-select').prop('hidden', !c)
    $('#btn-disconnect, #btn-logout-bottom').prop('hidden', !c)
    // No heading over an empty page while reconnecting after a reload
    $('#app .section-title').prop('hidden', !scenes.length)
    $('#burger').prop('hidden', !sessionActive) // the menu is empty when logged out

    // While reconnecting, the page stays exactly where it was: only the
    // banner appears. The login form is shown only when logged out.
    $('#welcome').prop('hidden', sessionActive)
    $('#app').prop('hidden', !sessionActive)
    $('#reconnect-banner').prop('hidden', !(sessionActive && !c))
  }

  // ------------------------------------------------------------------------
  // Confirmation dialog (native <dialog> element: gives a real modal with
  // focus trapping and Escape-to-cancel for free)
  // ------------------------------------------------------------------------

  var confirmDialog = document.getElementById('confirm-dialog')
  var pendingConfirm = null

  function requestConfirm (config) {
    pendingConfirm = config
    $('#confirm-title').text(config.title)
    $('#confirm-message').text(config.message)
    $('#confirm-ok').attr('class', 'btn ' + config.confirmClass).text(config.confirmLabel)
    confirmDialog.showModal()
  }

  $('#confirm-cancel, #confirm-x').on('click', function () { confirmDialog.close() })
  $('#confirm-ok').on('click', async function () {
    var config = pendingConfirm
    pendingConfirm = null
    confirmDialog.close()
    if (config) await config.action()
  })
  $(confirmDialog).on('close', function () { pendingConfirm = null })

  function confirmAction (verb, noun, command) {
    return function () {
      requestConfirm({
        title: verb + ' ' + noun + '?',
        message: 'Do you really want to ' + verb.toLowerCase() + ' the ' + noun.toLowerCase() + '?',
        confirmLabel: verb + ' ' + noun,
        confirmClass: 'is-danger',
        action: function () { return sendCommand(command) }
      })
    }
  }

  // ------------------------------------------------------------------------
  // Connecting
  // ------------------------------------------------------------------------

  // ---- Login session cookie -------------------------------------------
  // The address and password are kept in a cookie for 24 hours from the last
  // *manual* login (automatic reconnects deliberately don't renew it), so
  // switching apps or reloading the page never logs the user out. It is
  // Secure + SameSite=Strict, but not HttpOnly (this is a static site; the
  // script itself needs the password to reconnect).
  var SESSION_COOKIE = 'obsweb_session'
  var SESSION_MAX_AGE_S = 24 * 60 * 60

  function cookiePath () {
    return window.location.pathname.replace(/[^/]*$/, '') || '/'
  }

  function saveSession (address, password) {
    var value = encodeURIComponent(JSON.stringify({ address: address, password: password || '' }))
    document.cookie = SESSION_COOKIE + '=' + value + '; max-age=' + SESSION_MAX_AGE_S +
      '; path=' + cookiePath() + '; SameSite=Strict' +
      (window.location.protocol === 'https:' ? '; Secure' : '')
  }

  function readSession () {
    var match = document.cookie.match(new RegExp('(?:^|; )' + SESSION_COOKIE + '=([^;]*)'))
    if (!match) return null
    try {
      var session = JSON.parse(decodeURIComponent(match[1]))
      return session && session.address ? session : null
    } catch (e) {
      return null
    }
  }

  function clearSession () {
    document.cookie = SESSION_COOKIE + '=; max-age=0; path=' + cookiePath() + '; SameSite=Strict'
  }

  // ---- Remembered OBS address ------------------------------------------
  // Just the address (never the password), kept for a year so the login form
  // is always pre-filled. It survives log out, and is renewed on every visit
  // because some browsers (Safari) cap script-written cookies at 7 days.
  var ADDRESS_COOKIE = 'obsweb_address'
  var ADDRESS_MAX_AGE_S = 365 * 24 * 60 * 60

  function rememberAddress (address) {
    document.cookie = ADDRESS_COOKIE + '=' + encodeURIComponent(address) + '; max-age=' + ADDRESS_MAX_AGE_S +
      '; path=' + cookiePath() + '; SameSite=Strict' +
      (window.location.protocol === 'https:' ? '; Secure' : '')
    window.localStorage.setItem('obsAddress', address) // backup if cookies are cleared
  }

  function rememberedAddress () {
    var match = document.cookie.match(new RegExp('(?:^|; )' + ADDRESS_COOKIE + '=([^;]*)'))
    try {
      if (match) return decodeURIComponent(match[1])
    } catch (e) { /* damaged cookie: use the backup */ }
    return window.localStorage.getItem('obsAddress') || ''
  }

  // ---- Scroll position -------------------------------------------------
  // Coming back from another app can rebuild the page (reconnect) or reload it
  // (the browser discarded the tab), both of which jump to the top. So the
  // vertical position is kept in a cookie for a day and put back afterwards.
  var SCROLL_COOKIE = 'obsweb_scroll'
  var SCROLL_MAX_AGE_S = 24 * 60 * 60
  var scrollSaveTimer = null
  var scrollRestoreTimer = null

  function writeScrollCookie (value, maxAge) {
    document.cookie = SCROLL_COOKIE + '=' + value + '; max-age=' + maxAge +
      '; path=' + cookiePath() + '; SameSite=Strict' +
      (window.location.protocol === 'https:' ? '; Secure' : '')
  }

  function saveScroll () {
    clearTimeout(scrollSaveTimer)
    scrollSaveTimer = null
    // Not on the login page, and not while we are the ones moving the page
    if (!sceneSwitcher || scrollRestoreTimer) return
    writeScrollCookie(Math.round(window.scrollY), SCROLL_MAX_AGE_S)
  }

  var SCROLL_GLIDE_MS = 500

  function stopScrollRestore () {
    clearInterval(scrollRestoreTimer)
    scrollRestoreTimer = null
    $(document.scrollingElement).stop(true)
  }

  // Glides back to the saved position. The page grows as scenes, the preview
  // and the mixer arrive from OBS, so wait (briefly) until it is tall enough,
  // and glide again if it shifts afterwards. Touching the page stops it.
  function restoreScroll () {
    var match = document.cookie.match(new RegExp('(?:^|; )' + SCROLL_COOKIE + '=(\\d+)'))
    stopScrollRestore()
    if (!match || !Number(match[1])) return
    var y = Number(match[1])
    var started = Date.now()
    var $page = $(document.scrollingElement)
    scrollRestoreTimer = setInterval(function () {
      if ($page.is(':animated')) return
      var age = Date.now() - started
      if (age > 3000) return stopScrollRestore()
      var max = document.documentElement.scrollHeight - window.innerHeight
      var target = Math.min(y, max)
      // Still loading: don't glide to a half-way point unless it takes too long
      if (max < y && age < 1500) return
      if (Math.abs(window.scrollY - target) > 1) $page.animate({ scrollTop: target }, SCROLL_GLIDE_MS)
    }, 100)
  }

  $(window).on('scroll', function () {
    if (!scrollSaveTimer) scrollSaveTimer = setTimeout(saveScroll, 200)
  })
  $(window).on('pagehide', saveScroll)
  $(document).on('touchstart wheel mousedown keydown', stopScrollRestore)
  $(document).on('visibilitychange', function () {
    if (document.visibilityState === 'hidden') saveScroll()
    else if (sceneSwitcher) restoreScroll()
  })

  // ---- Connecting / reconnecting ---------------------------------------
  // sessionActive = the user is logged in. It stays true while the socket is
  // down and we are reconnecting, so the page and its state stay put.
  var sessionActive = false
  var connecting = false
  var manualLogin = false
  var suppressClose = false
  var currentDetails = null
  var reconnectTimer = null
  var reconnectAttempts = 0
  var giveUpTimer = null
  var RECONNECT_LIMIT_MS = 10000

  // Close the socket without it counting as a lost connection.
  async function closeSocket () {
    suppressClose = true
    try {
      await obs.disconnect()
    } finally {
      suppressClose = false
    }
  }

  // auto = true: reconnect from the saved cookie (does not renew it).
  // auto = false: log in with what is typed into the form / scanned / in the URL.
  async function connect (auto) {
    if (connecting) return
    connecting = true
    var $submit = $('#connect-form button[type=submit]')
    if (!auto) $submit.prop('disabled', true).text('Connecting…')
    try {
      if (!auto) {
        ObsDiag.begin()
        ObsDiag.log('Address typed: "' + $host.val() + '"')
        var typed = $password.val()
        ObsDiag.log('Password: ' + (!typed ? 'empty' : typed !== typed.trim() ? 'entered, HAS LEADING/TRAILING SPACES' : 'entered'))
        $('#diagnostics').prop('hidden', true).prop('open', false)
      }
      var details = auto ? readSession() : parseObsConnectionDetails($host.val(), $password.val())
      if (!details) {
        await logout('Session expired. Please log in again.')
        return
      }
      $host.val(details.address)
      $password.val(details.password || '')
      // Remembered even if the attempt fails, so it never has to be retyped
      if (!auto) rememberAddress(details.address)
      currentDetails = details
      manualLogin = !auto
      await closeSocket()
      var info = await obs.connect(details.address, details.password, ObsWeb.OBS_EVENT_SUBSCRIPTIONS)
      console.log('Connected to obs-websocket version ' + info.obsWebSocketVersion +
        ' (using RPC ' + info.negotiatedRpcVersion + ')')
    } catch (e) {
      console.log(e)
      // Logged out (or gave up) while this reconnect was still in flight
      if (auto && !sessionActive) return
      if (!auto) {
        ObsDiag.log('Error: ' + e.message)
        $('#diagnostics').prop('hidden', false).prop('open', true)
        // Not for a rejected password: OBS was clearly reached.
        if (e.code !== ObsWeb.AUTH_FAILED_CODE && currentDetails) ObsDiag.probe(currentDetails.address)
      }
      if (e.code === ObsWeb.AUTH_FAILED_CODE) {
        if (auto) {
          await logout('Password rejected. Please log in again.')
        } else {
          errorMessage = 'Please enter your password:'
          $password.trigger('focus')
          updateNav()
        }
      } else if (auto) {
        errorMessage = 'Reconnecting…'
        updateNav()
        scheduleReconnect(false)
      } else {
        errorMessage = e.message
        updateNav()
      }
    } finally {
      connecting = false
      $submit.prop('disabled', false).text('Connect')
    }
  }

  // Try again soon (or right now). Waits while the page is hidden - iOS
  // suspends it anyway - and resumes when it comes back (see checkConnection).
  function scheduleReconnect (immediate) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
    if (!sessionActive) return
    var delay = immediate ? 0 : Math.min(1000 * Math.pow(2, reconnectAttempts++), 10000)
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null
      if (!sessionActive || connected || document.visibilityState === 'hidden') return
      connect(true)
    }, delay)
  }

  // Reconnecting can't go on forever (e.g. after leaving the Wi-Fi network that
  // OBS is on). The limit only counts while the page is visible, so switching
  // apps doesn't use it up.
  function startGiveUpTimer () {
    if (giveUpTimer || !sessionActive || connected || document.visibilityState === 'hidden') return
    giveUpTimer = setTimeout(giveUp, RECONNECT_LIMIT_MS)
  }

  function stopGiveUpTimer () {
    clearTimeout(giveUpTimer)
    giveUpTimer = null
  }

  // Back to the login page. Unlike logout(), the saved 24-hour session is kept:
  // the form stays filled in, and a reload back on the right network logs in.
  async function giveUp () {
    giveUpTimer = null
    if (!sessionActive || connected) return
    await showLogin('Could not reconnect to OBS. Check your Wi-Fi network, then tap Connect.')
  }

  // The socket dropped while logged in: keep everything on screen, show the
  // banner, and reconnect.
  function connectionLost () {
    connected = false
    clearInterval(heartbeatInterval)
    heartbeatInterval = null
    errorMessage = 'Reconnecting…'
    updateNav()
    scheduleReconnect(true)
    startGiveUpTimer()
  }

  // Called whenever the page comes back (tab/app switched back, bfcache
  // restore, network back). A socket can be dead without the browser having
  // noticed yet, so a connected-looking page is pinged first.
  var checking = false
  async function checkConnection () {
    if (!sessionActive || document.visibilityState === 'hidden' || checking) return
    checking = true
    try {
      if (connected) {
        var alive = await Promise.race([
          obs.call('GetVersion').then(function () { return true }, function () { return false }),
          new Promise(function (resolve) { setTimeout(function () { resolve(false) }, 4000) })
        ])
        if (!alive && connected) {
          await closeSocket()
          connectionLost()
        }
      } else {
        startGiveUpTimer()
        if (!connecting) scheduleReconnect(true)
      }
    } finally {
      checking = false
    }
  }

  // Explicit log out: forgets the session.
  async function logout (message) {
    clearSession()
    stopScrollRestore()
    writeScrollCookie('', 0)
    $password.val('')
    window.history.replaceState('', document.title, window.location.pathname + window.location.search) // drop the hash
    await showLogin(message || 'Disconnected')
  }

  // Drops the connection and returns to the login page.
  async function showLogin (message) {
    sessionActive = false
    stopGiveUpTimer()
    clearTimeout(reconnectTimer)
    reconnectTimer = null
    reconnectAttempts = 0
    await closeSocket()
    destroyComponents()
    connected = false
    isProgramItemsPanelOpen = false
    isPreviewItemsPanelOpen = false
    errorMessage = message
    updateNav()
    window.scrollTo(0, 0)
  }

  // Everything that exists only while connected. Panel open/closed state is
  // kept so a reconnect restores the same view.
  function destroyComponents () {
    clearInterval(heartbeatInterval)
    heartbeatInterval = null
    heartbeat = {}
    updateStreamHealth(null)
    ;[sceneSwitcher, preview, mixer, programPanel, previewPanel, profileSelect, collectionSelect]
      .concat(sourceSwitchers)
      .forEach(function (component) { if (component) component.destroy() })
    sceneSwitcher = preview = mixer = programPanel = previewPanel = profileSelect = collectionSelect = null
    sourceSwitchers = []
    switcherKey = ''
    scenes = []
    $('#navmenu, #burger').removeClass('is-active')
  }

  obs.on('ConnectionClosed', function () {
    if (suppressClose) return
    console.log('Connection closed')
    if (sessionActive) connectionLost()
  })

  obs.on('Identified', async function () {
    console.log('Connected')
    connected = true
    sessionActive = true
    errorMessage = ''
    reconnectAttempts = 0
    stopGiveUpTimer()
    if (manualLogin && currentDetails) {
      saveSession(currentDetails.address, currentDetails.password) // starts the 24 h
      manualLogin = false
    }
    window.history.replaceState('', document.title, '#' + $host.val()) // for easy bookmarking
    updateNav()

    var data = await sendCommand('GetVersion')
    if (!connected) return // closed while waiting
    var version = data.obsWebSocketVersion || ''
    console.log('OBS-websocket version:', version)
    if ((data.supportedImageFormats || []).indexOf('webp') !== -1 &&
      document.createElement('canvas').toDataURL('image/webp').indexOf('data:image/webp') === 0) {
      imageFormat = 'webp'
    }

    isStudioMode = (await sendCommand('GetStudioModeEnabled')).studioModeEnabled || false
    isVirtualCamActive = (await sendCommand('GetVirtualCamStatus')).outputActive || false
    if (!connected) return

    mountComponents()
    startHeartbeat()
    updateNav()
  })

  function startHeartbeat () {
    clearInterval(heartbeatInterval)
    heartbeatInterval = setInterval(async function () {
      if (heartbeatBusy) return
      heartbeatBusy = true
      try {
        var stats = await sendCommand('GetStats')
        var streaming = await sendCommand('GetStreamStatus')
        var recording = await sendCommand('GetRecordStatus')
        if (!connected) return
        heartbeat = { stats: stats, streaming: streaming, recording: recording }
        updateStreamHealth(streaming)
        updateNav()
      } finally {
        heartbeatBusy = false
      }
    }, 1000)
  }

  // ------------------------------------------------------------------------
  // Components
  // ------------------------------------------------------------------------

  function mountComponents () {
    destroyComponents() // a reconnect rebuilds everything from fresh OBS state
    sceneSwitcher = new SceneSwitcher($('#scenes'), {
      buttonStyle: isIconMode ? 'icon' : 'text',
      editable: editable,
      onScenes: handleScenes
    })
    preview = new ProgramPreview(isSceneOnTop ? '#preview-top' : '#preview-bottom', { imageFormat: imageFormat })
    mixer = new AudioMixer($('#mixer'))
    programPanel = new SceneItemsPanel({
      mode: 'program',
      side: 'right',
      onClose: function () { isProgramItemsPanelOpen = false; updateNav() }
    })
    previewPanel = new SceneItemsPanel({
      mode: 'preview',
      side: 'left',
      onClose: function () { isPreviewItemsPanelOpen = false; updateNav() }
    })
    profileSelect = ProfileSelect($('#profile-select'))
    collectionSelect = SceneCollectionSelect($('#collection-select'))
    programPanel.setOpen(isProgramItemsPanelOpen)
    previewPanel.setOpen(isPreviewItemsPanelOpen && isStudioMode)
    restoreScroll()
  }

  // Scenes whose name contains "(switch)" get a thumbnail picker for their
  // items. Only rebuilt when that set of scenes actually changes.
  function handleScenes (list) {
    scenes = list
    var names = scenes
      .filter(function (scene) { return scene.sceneName.indexOf('(switch)') > 0 })
      .map(function (scene) { return scene.sceneName })
    var key = names.join('\n')
    if (key !== switcherKey) {
      switcherKey = key
      sourceSwitchers.forEach(function (s) { s.destroy() })
      sourceSwitchers = names.map(function (name) {
        return new SourceSwitcher($('#switchers'), { name: name, imageFormat: imageFormat, buttonStyle: 'screenshot' })
      })
    }
    updateNav()
  }

  // ------------------------------------------------------------------------
  // OBS events handled at app level
  // ------------------------------------------------------------------------

  obs.on('VirtualcamStateChanged', function (data) {
    isVirtualCamActive = !!(data && data.outputActive)
    updateNav()
  })

  obs.on('StudioModeStateChanged', function (data) {
    isStudioMode = !!(data && data.studioModeEnabled)
    if (!isStudioMode && isPreviewItemsPanelOpen) {
      isPreviewItemsPanelOpen = false
      if (previewPanel) previewPanel.setOpen(false)
    }
    updateNav()
  })

  obs.on('ReplayBufferStateChanged', function (data) {
    isReplaying = !!(data && data.outputActive)
    updateNav()
  })

  // ------------------------------------------------------------------------
  // Button handlers
  // ------------------------------------------------------------------------

  function setReplayError (message) {
    replayError = message
    updateNav()
    setTimeout(function () {
      replayError = ''
      updateNav()
    }, 5000)
  }

  $('#connect-form').on('submit', function (e) {
    e.preventDefault()
    connect(false)
  })

  ObsDiag.onChange(function () { $('#diagnostics-log').text(ObsDiag.text()) })

  // navigator.clipboard only exists on https, so fall back to select + copy.
  $('#diagnostics-copy').on('click', async function () {
    var $button = $(this)
    var copied = false
    try {
      await navigator.clipboard.writeText(ObsDiag.text())
      copied = true
    } catch (e) {
      var range = document.createRange()
      range.selectNodeContents(document.getElementById('diagnostics-log'))
      window.getSelection().removeAllRanges()
      window.getSelection().addRange(range)
      copied = document.execCommand('copy')
    }
    $button.text(copied ? 'Copied' : 'Select the text and copy it')
    setTimeout(function () { $button.text('Copy log') }, 2500)
  })

  // Swap the Donate button for the Venmo details
  $('#donate-button').on('click', function () {
    $(this).prop('hidden', true).attr('aria-expanded', 'true')
    // The logo is optional: it only appears if images/venmo.png exists
    $('#donate-logo')
      .on('load', function () { $(this).prop('hidden', false) })
      .attr('src', 'images/venmo.png')
    var panel = $('#donate-panel').prop('hidden', false)[0]
    panel.focus({ preventScroll: true })
    panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })

  $('#btn-disconnect, #btn-logout-bottom').on('click', function () { logout() })
  $('#stream-start').on('click', confirmAction('Start', 'Stream', 'StartStream'))
  $('#stream-stop').on('click', confirmAction('Stop', 'Stream', 'StopStream'))
  $('#rec-start').on('click', confirmAction('Start', 'Recording', 'StartRecord'))
  $('#rec-stop').on('click', confirmAction('Stop', 'Recording', 'StopRecord'))
  $('#rec-pause').on('click', function () { sendCommand('PauseRecord') })
  $('#rec-resume').on('click', function () { sendCommand('ResumeRecord') })
  $('#vcam-start').on('click', function () { sendCommand('StartVirtualCam') })
  $('#vcam-stop').on('click', function () { sendCommand('StopVirtualCam') })

  $('#btn-studio').on('click', function () {
    sendCommand('SetStudioModeEnabled', { studioModeEnabled: !isStudioMode })
  })

  $('#btn-preview-items').on('click', function () {
    isPreviewItemsPanelOpen = !isPreviewItemsPanelOpen
    if (previewPanel) previewPanel.setOpen(isPreviewItemsPanelOpen)
    updateNav()
  })

  $('#btn-program-items').on('click', function () {
    isProgramItemsPanelOpen = !isProgramItemsPanelOpen
    if (programPanel) programPanel.setOpen(isProgramItemsPanelOpen)
    updateNav()
  })

  $('#btn-scene-top').on('click', function () {
    isSceneOnTop = !isSceneOnTop
    if (isSceneOnTop) window.localStorage.setItem('isSceneOnTop', 'true')
    else window.localStorage.removeItem('isSceneOnTop')
    if (preview) preview.$root.appendTo(isSceneOnTop ? '#preview-top' : '#preview-bottom')
    updateNav()
  })

  $('#btn-edit').on('click', function () {
    editable = !editable
    if (sceneSwitcher) sceneSwitcher.setOptions({ editable: editable })
    updateNav()
  })

  $('#btn-icon-mode').on('click', function () {
    isIconMode = !isIconMode
    if (isIconMode) window.localStorage.setItem('isIconMode', 'true')
    else window.localStorage.removeItem('isIconMode')
    if (sceneSwitcher) sceneSwitcher.setOptions({ buttonStyle: isIconMode ? 'icon' : 'text' })
    updateNav()
  })

  $('#btn-replay').on('click', async function () {
    var data = await sendCommand('ToggleReplayBuffer')
    if (data.outputActive === undefined) setReplayError('Replay buffer is not enabled.')
    else {
      isReplaying = data.outputActive
      updateNav()
    }
  })

  $('#btn-save-replay').on('click', async function () {
    if (isSaveReplayDisabled) return
    var data = await sendCommand('GetReplayBufferStatus')
    if (!data.outputActive) {
      setReplayError('Replay buffer is not enabled.')
      return
    }
    await sendCommand('SaveReplayBuffer')
    // Show a tick for a moment and ignore clicks meanwhile, so a double-tap
    // can't save two clips.
    isSaveReplayDisabled = true
    isSaveReplay = true
    updateNav()
    setTimeout(function () {
      isSaveReplay = false
      isSaveReplayDisabled = false
      updateNav()
    }, 2500)
  })

  // Navigation hamburger menu on small screens
  $('#burger').on('click', function () {
    var active = !$('#burger').hasClass('is-active')
    $('#burger').toggleClass('is-active', active).attr('aria-expanded', active)
    $('#navmenu').toggleClass('is-active', active)
  })

  // ------------------------------------------------------------------------
  // QR code scanner (BarcodeDetector is not available in every browser)
  // ------------------------------------------------------------------------

  var qrDialog = document.getElementById('qr-dialog')
  var qrVideo = document.getElementById('qr-video')
  var qrStream = null
  var qrDetector = null
  var qrTimeout = null
  var qrOpen = false

  function setQrStatus (text, isError) {
    $('#qr-status').text(text).toggleClass('is-danger', !!isError)
  }

  async function checkQrScannerSupport () {
    if (!window.BarcodeDetector || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return
    var supported = true
    try {
      var formats = window.BarcodeDetector.getSupportedFormats ? await window.BarcodeDetector.getSupportedFormats() : null
      supported = !formats || formats.indexOf('qr_code') !== -1
    } catch (e) {
      console.debug('Could not check barcode formats', e)
    }
    $('#qr-button').prop('hidden', !supported)
  }

  async function startQrScanner () {
    if (qrOpen) return
    qrOpen = true
    setQrStatus('Starting camera...')
    qrDialog.showModal()
    try {
      qrDetector = qrDetector || new window.BarcodeDetector({ formats: ['qr_code'] })
      qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } })
      qrVideo.srcObject = qrStream
      await qrVideo.play()
      setQrStatus('Looking for OBS QR code...')
      scanQrCode()
    } catch (e) {
      stopQrScanner(false)
      setQrStatus(e.message || 'Could not start the QR scanner.', true)
    }
  }

  // close = false keeps the dialog open so an error can be shown in it.
  function stopQrScanner (close) {
    clearTimeout(qrTimeout)
    qrTimeout = null
    if (qrStream) qrStream.getTracks().forEach(function (track) { track.stop() })
    qrStream = null
    qrVideo.srcObject = null
    if (close !== false) {
      qrOpen = false
      if (qrDialog.open) qrDialog.close()
    }
  }

  async function scanQrCode () {
    if (!qrOpen || !qrStream) return
    try {
      var barcodes = qrVideo.readyState < 2 ? [] : await qrDetector.detect(qrVideo)
      var obsCode = barcodes.filter(function (b) { return /^obswss?:\/\//i.test(b.rawValue) })[0]
      if (obsCode) {
        connectToScannedQrCode(obsCode.rawValue)
        return
      }
      if (barcodes.length > 0) setQrStatus('This QR code is not an OBS websocket connection.', true)
    } catch (e) {
      console.debug('QR scan failed', e)
    }
    qrTimeout = setTimeout(scanQrCode, 250)
  }

  function connectToScannedQrCode (value) {
    try {
      var details = parseObsConnectionDetails(value, $password.val())
      $host.val(details.address)
      $password.val(details.password || '')
    } catch (e) {
      setQrStatus('This QR code is not an OBS websocket connection.', true)
      qrTimeout = setTimeout(scanQrCode, 250)
      return
    }
    stopQrScanner()
    connect(false)
  }

  $('#qr-button').on('click', startQrScanner)
  $('#qr-cancel, #qr-x').on('click', function () { stopQrScanner() })
  $(qrDialog).on('close', function () { stopQrScanner() })

  // ------------------------------------------------------------------------
  // Start-up
  // ------------------------------------------------------------------------

  $(async function () {
    Icons.apply()
    $host.attr('placeholder', ObsWeb.DEFAULT_OBS_ADDRESS)
    updateNav()

    var savedAddress = rememberedAddress()
    if (savedAddress) {
      $host.val(savedAddress)
      rememberAddress(savedAddress) // restart the year
    }

    checkQrScannerSupport()

    // Keep the screen on while the remote is open
    if ('wakeLock' in navigator) {
      try {
        await navigator.wakeLock.request('screen')
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(function () {})
        })
      } catch (e) {
        console.debug('Wake lock request failed', e)
      }
    }

    // Coming back to the page (switching apps, bfcache restore, network back)
    // must never log the user out: check the socket and reconnect if needed.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') stopGiveUpTimer()
    })
    document.addEventListener('visibilitychange', checkConnection)
    window.addEventListener('pageshow', checkConnection)
    window.addEventListener('online', checkConnection)
    window.addEventListener('focus', checkConnection)

    // Start-up order: an address in the URL hash wins (a deliberate login);
    // otherwise restore the saved 24-hour session straight away, so a reload
    // or a tab that was discarded in the background lands back in the app.
    var hash = document.location.hash
    var session = readSession()
    var parts = hash.length > 1 ? hash.slice(1).split('#') : []
    // The app writes the address it is connected to into the hash itself, so
    // a hash that merely matches the saved session must not override it.
    var hashIsDeliberate = parts.length > 0 && (
      parts.length > 1 || !session || parseObsConnectionDetails(parts[0]).address !== session.address
    )
    if (hashIsDeliberate) {
      // https://host/#ws://localhost:4455#password
      $host.val(parts[0])
      if (parts.length > 1) $password.val(parts.slice(1).join('#'))
      connect(false)
    } else if (session) {
      sessionActive = true
      errorMessage = 'Reconnecting…'
      $host.val(session.address)
      updateNav()
      connect(true)
      startGiveUpTimer()
    }
  })
})(jQuery)
