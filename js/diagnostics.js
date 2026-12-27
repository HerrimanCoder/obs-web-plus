/*
 * Connection log and failure probes, shown on the login page when connecting to
 * OBS goes wrong. The password is never written to the log.
 */
(function (global) {
  'use strict'

  var BUILD = '2026-12-27'
  var MAX_LINES = 300
  var PROBE_MS = 8000
  var lines = []
  var start = Date.now()
  var onChange = null

  function log (message) {
    var t = ((Date.now() - start) / 1000).toFixed(2)
    lines.push('[+' + t + 's] ' + message)
    if (lines.length > MAX_LINES) lines.shift()
    console.log('[obs]', message)
    if (onChange) onChange()
  }

  // Start a fresh log for a new login attempt, headed by facts about this device.
  function begin () {
    lines = []
    start = Date.now()
    log('OBS-web-plus build ' + BUILD + ', ' + new Date().toString())
    log('Page: ' + location.protocol + '//' + location.host + location.pathname)
    log('Secure context: ' + global.isSecureContext + ', online: ' + navigator.onLine)
    log('Browser: ' + navigator.userAgent)
  }

  // Opens a throw-away WebSocket and reports what happens to it.
  function probeSocket (label, address, protocol) {
    return new Promise(function (resolve) {
      var began = Date.now()
      var opened = false
      var done = false
      var ws

      function finish (result) {
        if (done) return
        done = true
        clearTimeout(timer)
        log('Probe ' + label + ': ' + result + ' (' + (Date.now() - began) + ' ms)')
        if (ws) {
          ws.onopen = ws.onclose = ws.onmessage = ws.onerror = null
          try { ws.close() } catch (e) { /* ignore */ }
        }
        resolve()
      }

      var timer = setTimeout(function () {
        finish(opened ? 'opened, but the server sent nothing' : 'no answer at all')
      }, PROBE_MS)

      try {
        ws = protocol ? new WebSocket(address, protocol) : new WebSocket(address)
      } catch (e) {
        finish('browser refused: ' + e.message)
        return
      }
      ws.onopen = function () { opened = true }
      ws.onmessage = function () { finish('SUCCESS - the server answered') }
      ws.onclose = function (ev) {
        finish((opened ? 'opened then closed' : 'failed to open') + ', code ' + ev.code +
          (ev.reason ? ' "' + ev.reason + '"' : ''))
      }
    })
  }

  // Is anything listening at that host and port, ignoring WebSockets entirely?
  async function probeHttp (address) {
    var url = address.replace(/^ws/i, 'http')
    var began = Date.now()
    var abort = new AbortController()
    var timer = setTimeout(function () { abort.abort() }, PROBE_MS)
    var result
    try {
      await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: abort.signal })
      result = 'the host and port answered'
    } catch (e) {
      result = e.name === 'AbortError' ? 'no answer at all' : 'failed: ' + e.message
    }
    clearTimeout(timer)
    log('Probe plain HTTP: ' + result + ' (' + (Date.now() - began) + ' ms)')
  }

  async function probe (address) {
    if (global.ObsWeb.isMixedContent(address)) {
      log('No extra tests: an https page is not allowed to open ' + address + '. Load this page over http.')
      return
    }
    log('Running extra tests against ' + address + ' (up to ' + (PROBE_MS / 1000) * 3 + ' s)...')
    await probeHttp(address)
    await probeSocket('WebSocket, no subprotocol', address)
    await probeSocket('WebSocket, msgpack (what the original OBS-web uses)', address, 'obswebsocket.msgpack')
    log('Tests finished.')
  }

  global.ObsDiag = {
    log: log,
    begin: begin,
    probe: probe,
    text: function () { return lines.join('\n') },
    onChange: function (fn) { onChange = fn }
  }
})(window)
