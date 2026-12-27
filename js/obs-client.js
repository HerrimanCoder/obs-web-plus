/*
 * OBS connection layer: a small obs-websocket v5 client built directly on the
 * browser's native WebSocket API, plus the shared helpers every other script
 * uses (exposed as window.ObsWeb).
 *
 * Protocol reference:
 * https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md
 */
(function (global) {
  'use strict'

  var OP = { Hello: 0, Identify: 1, Identified: 2, Reidentify: 3, Event: 5, Request: 6, RequestResponse: 7 }
  var AUTH_FAILED_CODE = 4009
  var CONNECT_TIMEOUT_MS = 20000

  // Bit flags for the `eventSubscriptions` field of the Identify message.
  var EventSubscription = {
    All: 2047, // every non-high-volume event
    InputVolumeMeters: 1 << 16 // high-volume: must be requested explicitly
  }

  function ObsClient () {
    this.ws = null
    this.identified = false
    this.listeners = {}
    this.pending = {}
    this.nextRequestId = 1
    this.abortConnect = null
  }

  // --- tiny event emitter -------------------------------------------------

  ObsClient.prototype.on = function (name, fn) {
    (this.listeners[name] = this.listeners[name] || []).push(fn)
  }

  ObsClient.prototype.off = function (name, fn) {
    var list = this.listeners[name]
    if (!list) return
    var i = list.indexOf(fn)
    if (i !== -1) list.splice(i, 1)
  }

  ObsClient.prototype.emit = function (name, data) {
    var list = (this.listeners[name] || []).slice()
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](data)
      } catch (e) {
        console.error('Error in "' + name + '" handler:', e)
      }
    }
  }

  // --- connection ----------------------------------------------------------

  // Plain JavaScript SHA-256 over a byte array. Only used as a fallback when
  // crypto.subtle is missing (pages served over plain http are not a "secure
  // context", so browsers hide crypto.subtle there).
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]

  function sha256Bytes (bytes) {
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]
    var len = bytes.length
    var padded = new Uint8Array(((len + 9 + 63) >> 6) << 6)
    padded.set(bytes)
    padded[len] = 0x80
    var view = new DataView(padded.buffer)
    view.setUint32(padded.length - 8, Math.floor(len / 0x20000000))
    view.setUint32(padded.length - 4, (len << 3) >>> 0)
    var w = new Array(64)
    for (var off = 0; off < padded.length; off += 64) {
      var t
      for (t = 0; t < 16; t++) w[t] = view.getUint32(off + t * 4)
      for (t = 16; t < 64; t++) {
        var x = w[t - 15]
        var y = w[t - 2]
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0
      }
      var a = h[0]; var b = h[1]; var c = h[2]; var d = h[3]
      var e = h[4]; var f = h[5]; var g = h[6]; var hh = h[7]
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
        var t1 = (hh + S1 + ((e & f) ^ (~e & g)) + SHA_K[t] + w[t]) | 0
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
        var t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
        hh = g; g = f; f = e; e = (d + t1) | 0
        d = c; c = b; b = a; a = (t1 + t2) | 0
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0
    }
    var out = new Uint8Array(32)
    var ov = new DataView(out.buffer)
    for (var i = 0; i < 8; i++) ov.setUint32(i * 4, h[i])
    return out
  }

  // base64(sha256(utf8(text))). Prefers the browser's built-in crypto (https),
  // falling back to the JavaScript implementation above (plain http).
  async function sha256Base64 (text) {
    var data = new TextEncoder().encode(text)
    var digest
    if (window.crypto && window.crypto.subtle) {
      digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
    } else {
      digest = sha256Bytes(data)
    }
    var binary = ''
    for (var i = 0; i < digest.length; i++) binary += String.fromCharCode(digest[i])
    return btoa(binary)
  }

  // Browsers block ws:// from an https page (except to this same computer).
  function isMixedContent (address) {
    return !!global.location && global.location.protocol === 'https:' &&
      /^ws:/i.test(address) && !/^ws:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(address)
  }

  function unreachableMessage (address) {
    return isMixedContent(address)
      ? 'Blocked by the browser: this page is https, so it cannot open ws://. Open the http:// version of this page.'
      : 'Could not connect to ' + address
  }

  function authError (message) {
    var err = new Error(message)
    err.code = AUTH_FAILED_CODE
    return err
  }

  ObsClient.prototype.connect = function (address, password, eventSubscriptions) {
    var self = this
    return new Promise(function (resolve, reject) {
      var ws
      var settled = false
      var hello = null

      var log = global.ObsDiag.log
      var stage = 'waiting for the network connection to open'

      function fail (err) {
        if (settled) return
        log('FAILED: ' + err.message + ' (while ' + stage + ')')
        settled = true
        self.abortConnect = null
        reject(err)
      }

      log('Opening WebSocket to ' + address + ' (subprotocol obswebsocket.json)')
      try {
        ws = new WebSocket(address, 'obswebsocket.json')
      } catch (e) {
        log('FAILED: the browser refused to open it - ' + e.name + ': ' + e.message)
        reject(e)
        return
      }
      self.ws = ws
      self.identified = false
      self.abortConnect = function () { fail(new Error('Connection aborted')) }

      ws.onopen = function () {
        stage = 'waiting for the OBS greeting (Hello)'
        log('Network connection opened')
      }

      ws.onerror = function () {
        // Browsers deliberately expose no detail here; onclose follows.
        if (settled) return
        log('WebSocket reported an error')
        // iOS reports a blocked connection with an error and no close event,
        // so don't sit waiting for one.
        setTimeout(function () {
          if (ws.readyState === 3) fail(new Error(unreachableMessage(address)))
        }, 500)
      }

      ws.onclose = function (ev) {
        if (self.ws !== ws) return
        log('Socket closed: code ' + ev.code + (ev.reason ? ' "' + ev.reason + '"' : ''))
        var wasIdentified = self.identified
        self.ws = null
        self.identified = false
        self.rejectPending(new Error('Connection closed'))
        if (!settled) {
          var err = new Error(ev.reason || unreachableMessage(address))
          err.code = ev.code
          fail(err)
        } else if (wasIdentified) {
          self.emit('ConnectionClosed', { code: ev.code })
        }
      }

      ws.onmessage = function (ev) {
        var msg
        try {
          msg = JSON.parse(ev.data)
        } catch (e) {
          log('Ignored a message that is not JSON')
          return
        }
        var d = msg.d || {}

        switch (msg.op) {
          case OP.Hello:
            hello = d
            stage = 'logging in (waiting for OBS to accept)'
            log('Hello from obs-websocket ' + d.obsWebSocketVersion + ', password required: ' + !!d.authentication)
            sendIdentify()
            break
          case OP.Identified:
            self.identified = true
            settled = true
            clearTimeout(timeout)
            log('Logged in to OBS')
            self.abortConnect = null
            self.emit('Identified', d)
            resolve({
              obsWebSocketVersion: hello && hello.obsWebSocketVersion,
              negotiatedRpcVersion: d.negotiatedRpcVersion
            })
            break
          case OP.Event:
            self.emit(d.eventType, d.eventData || {})
            break
          case OP.RequestResponse:
            self.handleResponse(d)
            break
        }
      }

      // secret = base64(sha256(password + salt))
      // auth   = base64(sha256(secret + challenge))
      async function sendIdentify () {
        try {
          var identify = {
            rpcVersion: hello.rpcVersion || 1,
            eventSubscriptions: eventSubscriptions
          }
          if (hello.authentication) {
            if (!password) {
              fail(authError('Please enter your password:'))
              ws.close()
              return
            }
            var secret = await sha256Base64(password + hello.authentication.salt)
            identify.authentication = await sha256Base64(secret + hello.authentication.challenge)
          }
          ws.send(JSON.stringify({ op: OP.Identify, d: identify }))
          log('Sent login reply')
        } catch (e) {
          fail(e)
          ws.close()
        }
      }

      // A server that never answers shouldn't leave us "connecting" forever.
      var timeout = setTimeout(function () {
        if (!settled) {
          log('Gave up after ' + CONNECT_TIMEOUT_MS / 1000 + ' s, socket state ' + ws.readyState + ' (0 = never opened, 1 = open)')
          fail(new Error('Connection timed out'))
          try { ws.close() } catch (e) { /* ignore */ }
        }
      }, CONNECT_TIMEOUT_MS)
      ws.addEventListener('close', function () { clearTimeout(timeout) })
    })
  }

  ObsClient.prototype.disconnect = function () {
    var ws = this.ws
    if (!ws) return Promise.resolve()
    var wasIdentified = this.identified
    this.ws = null
    this.identified = false
    ws.onopen = ws.onclose = ws.onmessage = ws.onerror = null
    try { ws.close() } catch (e) { /* already closed */ }
    this.rejectPending(new Error('Disconnected'))
    if (this.abortConnect) this.abortConnect()
    if (wasIdentified) this.emit('ConnectionClosed', { code: 1000 })
    return Promise.resolve()
  }

  // --- requests ------------------------------------------------------------

  ObsClient.prototype.call = function (requestType, requestData) {
    var self = this
    if (!this.ws || !this.identified) {
      return Promise.reject(new Error('Not connected to OBS'))
    }
    return new Promise(function (resolve, reject) {
      var id = String(self.nextRequestId++)
      self.pending[id] = { resolve: resolve, reject: reject, type: requestType }
      self.ws.send(JSON.stringify({
        op: OP.Request,
        d: { requestType: requestType, requestId: id, requestData: requestData || {} }
      }))
    })
  }

  ObsClient.prototype.handleResponse = function (d) {
    var entry = this.pending[d.requestId]
    if (!entry) return
    delete this.pending[d.requestId]
    var status = d.requestStatus || {}
    if (status.result) {
      entry.resolve(d.responseData || {})
    } else {
      var err = new Error(status.comment || ('Request ' + entry.type + ' failed'))
      err.code = status.code
      entry.reject(err)
    }
  }

  ObsClient.prototype.rejectPending = function (err) {
    var pending = this.pending
    this.pending = {}
    Object.keys(pending).forEach(function (id) { pending[id].reject(err) })
  }

  // --- shared helpers --------------------------------------------------------

  var obs = new ObsClient()
  var DEFAULT_OBS_ADDRESS = 'ws://localhost:4455'

  // Accepts "host:port", "ws://host:port", or the "obsws://host:port/password"
  // links that OBS puts in its connection QR code.
  function parseObsConnectionDetails (inputAddress, inputPassword) {
    var address = (inputAddress || DEFAULT_OBS_ADDRESS).trim()
    var password = inputPassword

    if (/^obswss?:\/\//i.test(address)) {
      var url = new URL(address)
      var protocol = url.protocol === 'obswss:' ? 'wss:' : 'ws:'
      address = protocol + '//' + url.host
      password = decodeURIComponent(url.pathname.slice(1)) || password
    }

    if (address.indexOf('://') === -1) {
      var secure = /:443$/.test(address)
      address = (secure ? 'wss://' : 'ws://') + address
    }

    return { address: address, password: password }
  }

  // Never rejects: failures are logged and an empty object is returned, so UI
  // code can read fields off the result without try/catch.
  function sendCommand (command, params) {
    return obs.call(command, params || {}).catch(function (e) {
      console.log('Error sending command', command, '- error is:', e.message)
      return {}
    })
  }

  // Keeps track of listeners added to the shared `obs` object so a component
  // can remove all of them when it is destroyed (components are rebuilt on
  // every reconnect; without this, listeners would pile up).
  function listeners () {
    var added = []
    return {
      on: function (name, fn) {
        obs.on(name, fn)
        added.push([name, fn])
      },
      clear: function () {
        added.forEach(function (pair) { obs.off(pair[0], pair[1]) })
        added = []
      }
    }
  }

  global.ObsWeb = {
    obs: obs,
    EventSubscription: EventSubscription,
    DEFAULT_OBS_ADDRESS: DEFAULT_OBS_ADDRESS,
    OBS_EVENT_SUBSCRIPTIONS: EventSubscription.All | EventSubscription.InputVolumeMeters,
    parseObsConnectionDetails: parseObsConnectionDetails,
    isMixedContent: isMixedContent,
    sendCommand: sendCommand,
    listeners: listeners,
    AUTH_FAILED_CODE: AUTH_FAILED_CODE
  }

  // Handy for poking at OBS from the browser console.
  global.sendCommand = sendCommand
})(window)
