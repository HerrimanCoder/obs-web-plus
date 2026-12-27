/*
 * Audio mixer: VuMeter (level bars + clip indicators), ChannelView (one
 * channel strip with fader / mute / monitor) and AudioMixer (the whole panel).
 */
(function ($, global) {
  'use strict'

  var obs = ObsWeb.obs
  var sendCommand = ObsWeb.sendCommand
  var A = ObsAudio

  // ------------------------------------------------------------------------
  // VuMeter
  // ------------------------------------------------------------------------

  function VuMeter () {
    this.columns = []
    this.clipped = []
    this.clipTimers = []

    this.$el = $('<div class="vu-meter-wrap">')
    var $scale = $('<div class="vu-meter-scale" aria-hidden="true">').appendTo(this.$el)
    // Major ticks every 20 dB (OBS uses 6 dB, too dense for a narrow card).
    for (var db = 0; db >= A.METER_FLOOR_DB; db -= 20) {
      $('<span class="vu-meter-tick">')
        .css('bottom', A.meterDbToPercent(db) + '%')
        .text(db)
        .appendTo($scale)
    }
    this.$meter = $('<div class="vu-meter">').appendTo(this.$el)
    this.setLevels(null)
  }

  // One column per audio channel (mono, stereo, 5.1, ...).
  VuMeter.prototype.ensureColumns = function (count) {
    var self = this
    if (this.columns.length === count) return
    this.$meter.empty()
    this.columns = []
    for (var i = 0; i < count; i++) {
      (function (index) {
        var $col = $('<div class="vu-meter-column">').appendTo(self.$meter)
        var $dot = $('<span class="vu-meter-clip-dot">')
        var $clip = $('<button type="button" class="vu-meter-clip">')
          .append($dot)
          .on('click', function () { self.resetClip(index) })
          .appendTo($col)
        var $fill = $('<div class="vu-meter-fill">')
        $('<div class="vu-meter-bar">').append($fill).appendTo($col)
        var $value = $('<span class="vu-meter-value">').appendTo($col)
        self.columns.push({ $clip: $clip, $dot: $dot, $fill: $fill, $value: $value })
        self.showClip(index)
      })(i)
    }
  }

  // levels: array of [magnitudeMul, peakMul, inputPeakMul], one per channel.
  VuMeter.prototype.setLevels = function (levels) {
    var chans = levels && levels.length ? levels : [[0, 0, 0]]
    this.ensureColumns(chans.length)
    for (var i = 0; i < chans.length; i++) {
      var peakDb = A.mulToMeterDb(chans[i][1])
      var col = this.columns[i]
      col.$fill.css('clip-path', 'inset(' + (100 - A.meterDbToPercent(peakDb)) + '% 0 0 0)')
      col.$value.text(peakDb <= A.METER_FLOOR_DB ? '-∞' : peakDb.toFixed(0))

      // The clip indicator latches once the raw (fader-independent) input
      // peak reaches 0 dB, and stays lit until tapped or auto-reset.
      if (A.mulToMeterDb(chans[i][2]) >= A.METER_CLIP_DB && !this.clipped[i]) {
        this.setClipped(i)
      }
    }
  }

  VuMeter.prototype.setClipped = function (i) {
    var self = this
    this.clipped[i] = true
    clearTimeout(this.clipTimers[i])
    this.clipTimers[i] = setTimeout(function () { self.resetClip(i) }, A.CLIP_AUTO_RESET_MS)
    this.showClip(i)
  }

  VuMeter.prototype.resetClip = function (i) {
    clearTimeout(this.clipTimers[i])
    this.clipped[i] = false
    this.showClip(i)
  }

  VuMeter.prototype.showClip = function (i) {
    var col = this.columns[i]
    if (!col) return
    var clipped = !!this.clipped[i]
    col.$dot.toggleClass('is-clipped', clipped)
    col.$clip.attr({
      title: clipped ? 'Clipped - tap to reset' : 'No clipping detected',
      'aria-label': 'Clip indicator' + (clipped ? ', clipped, tap to reset' : ', no clipping')
    })
  }

  VuMeter.prototype.setMuted = function (muted) {
    this.$el.toggleClass('is-muted', !!muted)
  }

  VuMeter.prototype.destroy = function () {
    this.clipTimers.forEach(function (t) { clearTimeout(t) })
  }

  // ------------------------------------------------------------------------
  // ChannelView
  // ------------------------------------------------------------------------

  var SEND_INTERVAL_MS = 66 // ~15 updates/sec while dragging
  var DOUBLE_TAP_RESET_MS = 350

  // opts: inputName, volumeDb, inputMuted, isGlobal, monitorType, onHide()
  function ChannelView (opts) {
    var self = this
    this.inputName = opts.inputName
    this.volumeDb = opts.volumeDb // the authoritative value from OBS
    this.inputMuted = opts.inputMuted
    this.monitorType = opts.monitorType
    this.onHide = opts.onHide
    this.sliderValue = opts.volumeDb // what the fader/text field currently show
    this.isEditing = false // fader being dragged
    this.isEditingDb = false // dB text field being typed in
    this.lastSentAt = 0
    this.lastPointerDownAt = 0

    this.$el = $(
      '<div class="mixer-channel">' +
        '<div class="mixer-channel-header">' +
          '<div class="mixer-channel-header-top">' +
            '<span class="mixer-channel-global" hidden>Global</span>' +
            '<div class="mixer-channel-header-actions">' +
              '<button type="button" class="mixer-header-button js-monitor"><span class="icon"></span></button>' +
              '<button type="button" class="mixer-header-button js-hide" title="Hide this channel from the mixer">' +
                '<span class="icon" data-icon="eye-off"></span></button>' +
            '</div>' +
          '</div>' +
          '<span class="mixer-channel-name"></span>' +
          '<div class="mixer-channel-db">' +
            '<input class="mixer-channel-db-input" type="text" inputmode="decimal">' +
            '<span class="mixer-channel-db-unit">dB</span>' +
          '</div>' +
        '</div>' +
        '<div class="mixer-channel-body">' +
          '<div class="mixer-fader-wrap">' +
            '<input class="mixer-fader" type="range" step="0.5" title="Double-tap or double-click to reset to 0 dB">' +
          '</div>' +
        '</div>' +
        '<button type="button" class="btn mixer-mute-button"><span class="icon"></span><span class="js-mute-label"></span></button>' +
      '</div>'
    )

    this.$global = this.$el.find('.mixer-channel-global')
    this.$monitor = this.$el.find('.js-monitor')
    this.$db = this.$el.find('.mixer-channel-db-input')
    this.$fader = this.$el.find('.mixer-fader')
    this.$mute = this.$el.find('.mixer-mute-button')

    this.$el.find('.mixer-channel-name').attr('title', this.inputName).text(this.inputName)
    this.$monitor.attr('aria-label', 'Toggle local monitoring for ' + this.inputName)
    this.$el.find('.js-hide').attr('aria-label', 'Hide ' + this.inputName + ' from the mixer')
    this.$db.attr('aria-label', 'Exact volume in dB for ' + this.inputName)
    this.$fader
      .attr({ min: A.MIN_VOLUME_DB, max: A.MAX_VOLUME_DB, 'aria-label': 'Volume for ' + this.inputName })

    // The VU meter sits in front of the fader inside the channel body.
    this.meter = new VuMeter()
    this.$el.find('.mixer-channel-body').prepend(this.meter.$el)
    Icons.apply(this.$el)

    this.$monitor.on('click', function () { self.toggleMonitor() })
    this.$el.find('.js-hide').on('click', function () { if (self.onHide) self.onHide() })
    this.$mute.on('click', function () {
      sendCommand('SetInputMute', { inputName: self.inputName, inputMuted: !self.inputMuted })
    })

    // Fader. Local edits are only ever written to OBS in response to a real
    // user gesture here - never from the initial load or a remote change.
    this.$fader
      .on('pointerdown', function (e) { self.onFaderPointerDown(e) })
      .on('input', function () { self.onFaderInput() })
      .on('change', function () { self.onFaderCommit() })
      .on('pointercancel', function () { self.onFaderPointerCancel() })

    // dB text field (type="text": iOS's numeric keypad has no minus key).
    this.$db
      .on('focus', function () { self.isEditingDb = true })
      .on('blur', function () { self.commitDbInput() })
      .on('keydown', function (e) {
        if (e.key === 'Enter') {
          $(this).blur() // commits via the blur handler
        } else if (e.key === 'Escape') {
          self.isEditingDb = false // cancel: nothing is sent
          self.syncFromOBS()
          $(this).blur()
        }
      })

    this.setGlobal(opts.isGlobal)
    this.setMuted(this.inputMuted)
    this.setMonitorType(this.monitorType)
    this.syncFromOBS()
  }

  // Follow OBS's real state, unless the user is mid-edit (remote updates must
  // not fight an in-progress drag or typing).
  ChannelView.prototype.syncFromOBS = function () {
    if (!this.isEditing && !this.isEditingDb) this.sliderValue = this.volumeDb
    this.render()
  }

  ChannelView.prototype.render = function () {
    this.$fader.val(this.sliderValue)
    if (!this.isEditingDb) this.$db.val(this.sliderValue.toFixed(1))
    this.$fader.attr('aria-valuetext', this.sliderValue.toFixed(1) + ' dB')
  }

  ChannelView.prototype.setVolume = function (db) {
    this.volumeDb = db
    this.syncFromOBS()
  }

  ChannelView.prototype.setMuted = function (muted) {
    this.inputMuted = !!muted
    this.$el.toggleClass('is-muted', this.inputMuted)
    this.$mute
      .toggleClass('is-danger', this.inputMuted)
      .toggleClass('is-success', !this.inputMuted)
      .attr({ 'aria-pressed': this.inputMuted, title: this.inputMuted ? 'Unmute' : 'Mute' })
    Icons.set(this.$mute.find('.icon'), this.inputMuted ? 'volume-off' : 'volume-high')
    this.$mute.find('.js-mute-label').text(this.inputMuted ? 'Unmute' : 'Mute')
    this.meter.setMuted(this.inputMuted)
  }

  ChannelView.prototype.setMonitorType = function (type) {
    this.monitorType = type
    var on = type === A.MONITOR_TYPE_MONITOR_AND_OUTPUT
    this.$monitor
      .toggleClass('is-active', on)
      .attr({
        'aria-pressed': on,
        title: on
          ? 'Monitoring on (audible locally) - tap to turn off'
          : 'Monitoring off - tap to also hear this locally'
      })
    Icons.set(this.$monitor.find('.icon'), on ? 'headphones' : 'headphones-off')
  }

  ChannelView.prototype.setGlobal = function (isGlobal) {
    this.$global.prop('hidden', !isGlobal)
  }

  ChannelView.prototype.setLevels = function (levels) {
    this.meter.setLevels(levels)
  }

  // Only ever toggles NONE <-> MONITOR_AND_OUTPUT, never MONITOR_ONLY (which
  // would silently drop the source from the stream). See audio-helpers.js.
  ChannelView.prototype.toggleMonitor = function () {
    var next = this.monitorType === A.MONITOR_TYPE_MONITOR_AND_OUTPUT
      ? A.MONITOR_TYPE_NONE
      : A.MONITOR_TYPE_MONITOR_AND_OUTPUT
    sendCommand('SetInputAudioMonitorType', { inputName: this.inputName, monitorType: next })
  }

  ChannelView.prototype.sendVolume = function (db) {
    sendCommand('SetInputVolume', { inputName: this.inputName, inputVolumeDb: db })
  }

  // Double-tap-to-reset is detected from pointerdown timing rather than the
  // native dblclick, whose touch emulation is unreliable on iOS/iPadOS.
  // preventDefault on the second pointerdown stops the range input jumping to
  // the touch position and briefly overwriting the reset.
  ChannelView.prototype.onFaderPointerDown = function (event) {
    var now = performance.now()
    if (now - this.lastPointerDownAt < DOUBLE_TAP_RESET_MS) {
      this.lastPointerDownAt = 0
      event.preventDefault()
      this.sliderValue = 0
      this.render()
      this.sendVolume(0)
      return
    }
    this.lastPointerDownAt = now
    this.isEditing = true
  }

  ChannelView.prototype.onFaderInput = function () {
    this.sliderValue = Number(this.$fader.val())
    this.render()
    var now = performance.now()
    if (now - this.lastSentAt >= SEND_INTERVAL_MS) {
      this.lastSentAt = now
      this.sendVolume(this.sliderValue)
    }
  }

  ChannelView.prototype.onFaderCommit = function () {
    this.sliderValue = Number(this.$fader.val())
    this.sendVolume(this.sliderValue)
    this.isEditing = false
  }

  // If the gesture is cancelled (e.g. iOS hands the touch to a system
  // gesture) `change` never fires; release the edit lock so the fader keeps
  // following OBS, and forget the tap time so a re-tap isn't misread as the
  // second tap of a double-tap.
  ChannelView.prototype.onFaderPointerCancel = function () {
    this.isEditing = false
    this.lastPointerDownAt = 0
    this.syncFromOBS()
  }

  ChannelView.prototype.commitDbInput = function () {
    if (!this.isEditingDb) return // Escape already cancelled this edit
    var parsed = Number.parseFloat(this.$db.val())
    this.isEditingDb = false
    if (Number.isNaN(parsed)) {
      this.syncFromOBS() // unparseable: fall back to OBS's value
      return
    }
    this.sliderValue = Math.min(A.MAX_VOLUME_DB, Math.max(A.MIN_VOLUME_DB, parsed))
    this.render()
    this.sendVolume(this.sliderValue)
  }

  ChannelView.prototype.destroy = function () {
    this.meter.destroy()
    this.$el.remove()
  }

  // ------------------------------------------------------------------------
  // AudioMixer
  // ------------------------------------------------------------------------

  // Which channels exist is driven entirely by the InputVolumeMeters event:
  // obs-websocket keeps a meter for every audio-capable input that is
  // currently active on the program output, which is the same set OBS's own
  // mixer starts from (it covers sources inside groups/nested scenes and the
  // global devices). A source that appears there gets its volume/mute/monitor
  // state fetched once and becomes a channel; one that stops appearing for
  // REMOVE_AFTER_MS is dropped.
  var REMOVE_AFTER_MS = 1000 // rides out brief deactivation during a transition
  var RETRY_AFTER_MS = 5000 // wait before retrying a failed state fetch

  function AudioMixer ($container) {
    var self = this
    this.channels = [] // { inputName, inputUuid, meterUuid, volumeDb, inputMuted, monitorType, view }
    this.ready = false
    this.specialNames = {}
    this.hiddenNames = {}
    this.showHidden = false
    this.lastSeen = {}
    this.pendingNames = {}
    this.failedAt = {}
    this.stateEpoch = 0 // bumped when all state is discarded (collection switch)
    this.switchingCollection = false
    this.latestLevels = {} // raw meter data, mutated every ~50 ms
    this.rafHandle = null
    this.destroyed = false
    this.listeners = ObsWeb.listeners()

    try {
      JSON.parse(window.localStorage.getItem('audioMixerHiddenSources') || '[]').forEach(function (name) {
        self.hiddenNames[name] = true
      })
    } catch (e) { /* ignore corrupt saved value */ }

    this.buildDom($container)
    this.bindEvents()
    this.refreshSpecialInputs()
    this.readyTimeout = setTimeout(function () {
      // Should meters never arrive (nothing active), show the empty state.
      self.ready = true
      self.renderChannels()
    }, 1500)
    this.renderChannels()
  }

  AudioMixer.prototype.buildDom = function ($container) {
    var self = this
    this.$root = $('<section class="audio-mixer">').appendTo($container)

    var $heading = $('<div class="audio-mixer-heading">').appendTo(this.$root)
    var $top = $('<div class="audio-mixer-heading-top">').appendTo($heading)
    $('<h2 class="audio-mixer-title">').text('Audio Mixer').appendTo($top)
    this.$panic = $('<button type="button" class="btn is-small audio-mixer-panic">')
      .append($('<span class="icon" data-icon="alert">'), $('<span class="js-label">'))
      .on('click', function () { self.togglePanic() })
      .appendTo($top)
    $('<p class="subtitle">')
      .text("Volume and mute for every audio source that's currently live on the program output " +
        '(including sources inside groups and nested scenes), plus your global audio devices (Desktop Audio, Mic/Aux).')
      .appendTo($heading)

    this.$message = $('<p class="has-text-grey">').appendTo(this.$root)
    this.$row = $('<div class="audio-mixer-row">').appendTo(this.$root)
    this.$channels = $('<div class="audio-mixer-channels">').appendTo(this.$row)

    // Approximate combined-mix meter, pinned right of the scrolling strip.
    var $master = $('<div class="audio-mixer-master" title="Approximate combined mix level - not exact, and not adjustable here.">')
      .appendTo(this.$row)
    $('<span class="audio-mixer-master-label">').text('Mix').appendTo($master)
    this.masterMeter = new VuMeter()
    $('<div class="audio-mixer-master-meter">').append(this.masterMeter.$el).appendTo($master)

    this.$hidden = $('<div class="audio-mixer-hidden">').appendTo(this.$root)
    Icons.apply(this.$root)
  }

  // Global devices get a "Global" badge and are listed first.
  AudioMixer.prototype.refreshSpecialInputs = async function () {
    var data = await sendCommand('GetSpecialInputs')
    if (this.destroyed) return
    var names = {}
    Object.keys(data || {}).forEach(function (key) {
      if (typeof data[key] === 'string' && data[key].length > 0) names[data[key]] = true
    })
    this.specialNames = names
    this.renderChannels()
  }

  AudioMixer.prototype.saveHidden = function () {
    window.localStorage.setItem('audioMixerHiddenSources', JSON.stringify(Object.keys(this.hiddenNames)))
  }

  // Redraws everything except live levels: which channels are visible and in
  // what order, the status line, the panic button and the hidden-sources list.
  AudioMixer.prototype.renderChannels = function () {
    var self = this

    // Stable sort: global devices first, otherwise first-seen order.
    var sorted = this.channels
      .map(function (c, i) { return { c: c, i: i } })
      .sort(function (a, b) {
        var d = Number(!!self.specialNames[b.c.inputName]) - Number(!!self.specialNames[a.c.inputName])
        return d || a.i - b.i
      })
      .map(function (x) { return x.c })
    var visible = sorted.filter(function (c) { return !self.hiddenNames[c.inputName] })
    var hidden = sorted.filter(function (c) { return self.hiddenNames[c.inputName] })

    var message = ''
    if (!this.ready && this.channels.length === 0) message = 'Loading audio sources…'
    else if (this.channels.length === 0) message = 'No live audio sources found.'
    else if (visible.length === 0) message = 'All live audio sources are hidden.'
    this.$message.text(message).prop('hidden', !message)
    this.$row.prop('hidden', visible.length === 0)

    this.channels.forEach(function (c) { c.view.$el.detach() })
    visible.forEach(function (c) {
      c.view.setGlobal(!!self.specialNames[c.inputName])
      self.$channels.append(c.view.$el)
    })

    this.updatePanic()
    this.renderHidden(hidden)
    this.flushLevels()
  }

  AudioMixer.prototype.renderHidden = function (hidden) {
    var self = this
    this.$hidden.empty()
    if (hidden.length === 0) return

    $('<button type="button" class="audio-mixer-hidden-toggle">')
      .text((this.showHidden ? 'Hide ' : 'Show ') + hidden.length + ' hidden source' + (hidden.length === 1 ? '' : 's'))
      .on('click', function () {
        self.showHidden = !self.showHidden
        self.renderChannels()
      })
      .appendTo(this.$hidden)

    if (!this.showHidden) return
    var $list = $('<ul class="audio-mixer-hidden-list">').appendTo(this.$hidden)
    hidden.forEach(function (c) {
      var $li = $('<li>').appendTo($list)
      $('<span>').text(c.inputName).appendTo($li)
      $('<button type="button" class="btn is-small">')
        .text('Show in mixer')
        .on('click', function () {
          delete self.hiddenNames[c.inputName]
          self.saveHidden()
          self.renderChannels()
        })
        .appendTo($li)
    })
  }

  // Panic button: mute (or unmute) every known source at once, including
  // hidden ones - hiding only opts a channel out of the UI, it's still a live
  // OBS source. Flips to "Unmute All" when everything is already muted.
  AudioMixer.prototype.allMuted = function () {
    return this.channels.length > 0 && this.channels.every(function (c) { return c.inputMuted })
  }

  AudioMixer.prototype.updatePanic = function () {
    var allMuted = this.allMuted()
    this.$panic
      .prop('disabled', this.channels.length === 0)
      .toggleClass('is-danger', !allMuted)
      .toggleClass('is-warning', allMuted)
      .attr('title', allMuted ? 'Unmute all audio sources' : 'Mute all audio sources')
    this.$panic.find('.js-label').text(allMuted ? 'Unmute All' : 'Panic: Mute All')
  }

  AudioMixer.prototype.togglePanic = function () {
    var targetMuted = !this.allMuted()
    this.channels.forEach(function (c) {
      sendCommand('SetInputMute', { inputName: c.inputName, inputMuted: targetMuted })
    })
  }

  // Raw meter data arrives ~20 times a second; DOM updates are limited to at
  // most one per paint via requestAnimationFrame.
  AudioMixer.prototype.scheduleLevelsFlush = function () {
    var self = this
    if (this.rafHandle !== null) return
    this.rafHandle = requestAnimationFrame(function () {
      self.rafHandle = null
      self.flushLevels()
    })
  }

  AudioMixer.prototype.flushLevels = function () {
    var levels = this.latestLevels
    this.channels.forEach(function (c) { c.view.setLevels(levels[c.inputName]) })
    // Sums every known channel, hidden ones too - they are still live audio.
    this.masterMeter.setLevels(A.sumMasterLevels(
      this.channels.map(function (c) { return c.inputName }),
      levels
    ))
  }

  // Fetch the current volume/mute/monitor state of a newly seen source. This
  // never writes anything to OBS. Addressed by UUID when the meters give one,
  // so the state belongs to the metered input and not to another input that
  // happens to share its name.
  AudioMixer.prototype.addChannel = async function (inputName, inputUuid) {
    var epoch = this.stateEpoch
    var target = inputUuid ? { inputUuid: inputUuid } : { inputName: inputName }
    this.pendingNames[inputName] = true
    try {
      var results = await Promise.all([
        obs.call('GetInputVolume', target),
        obs.call('GetInputMute', target),
        obs.call('GetInputAudioMonitorType', target)
      ])
      if (epoch !== this.stateEpoch || this.destroyed) return // state was reset - stale
      var seen = this.lastSeen[inputName]
      // Gone again (or renamed) while fetching: let the next meter batch decide.
      if (seen === undefined || performance.now() - seen > REMOVE_AFTER_MS) return
      if (this.channels.some(function (c) { return c.inputName === inputName })) return
      delete this.failedAt[inputName]

      var channel = {
        inputName: inputName,
        inputUuid: inputUuid || inputName,
        meterUuid: inputUuid || null,
        volumeDb: typeof results[0].inputVolumeDb === 'number' ? results[0].inputVolumeDb : 0,
        inputMuted: !!results[1].inputMuted,
        monitorType: results[2].monitorType || A.MONITOR_TYPE_NONE
      }
      channel.view = this.makeView(channel)
      this.channels.push(channel)
      this.renderChannels()
    } catch (e) {
      if (epoch !== this.stateEpoch) return
      console.log('Could not load audio state for', inputName, '- error is:', e.message)
      this.failedAt[inputName] = performance.now()
    } finally {
      if (epoch === this.stateEpoch) delete this.pendingNames[inputName]
    }
  }

  // Inputs are matched by name, and a different scene collection can reuse
  // names for unrelated inputs, so a collection switch starts from scratch.
  AudioMixer.prototype.resetChannels = function () {
    this.stateEpoch++
    this.channels.forEach(function (c) { c.view.destroy() })
    this.channels = []
    this.lastSeen = {}
    this.pendingNames = {}
    this.failedAt = {}
    this.latestLevels = {}
    this.renderChannels()
  }

  AudioMixer.prototype.removeChannel = function (inputName) {
    this.channels = this.channels.filter(function (c) {
      if (c.inputName !== inputName) return true
      c.view.destroy()
      return false
    })
    delete this.latestLevels[inputName]
    delete this.lastSeen[inputName]
    this.renderChannels()
  }

  AudioMixer.prototype.findChannel = function (inputName) {
    for (var i = 0; i < this.channels.length; i++) {
      if (this.channels[i].inputName === inputName) return this.channels[i]
    }
    return null
  }

  AudioMixer.prototype.bindEvents = function () {
    var self = this
    var l = this.listeners

    l.on('CurrentSceneCollectionChanging', function () {
      self.switchingCollection = true
      self.resetChannels()
    })
    l.on('CurrentSceneCollectionChanged', function () {
      self.switchingCollection = false
      self.resetChannels()
      self.refreshSpecialInputs() // global devices are per collection too
    })
    l.on('InputMuteStateChanged', function (data) {
      var c = self.findChannel(data.inputName)
      if (!c) return
      c.inputMuted = data.inputMuted
      c.view.setMuted(c.inputMuted)
      self.updatePanic()
    })
    l.on('InputVolumeChanged', function (data) {
      var c = self.findChannel(data.inputName)
      if (!c) return
      c.volumeDb = data.inputVolumeDb
      c.view.setVolume(c.volumeDb)
    })
    l.on('InputAudioMonitorTypeChanged', function (data) {
      var c = self.findChannel(data.inputName)
      if (!c) return
      c.monitorType = data.monitorType
      c.view.setMonitorType(c.monitorType)
    })
    // Everything is keyed by input name (what the meters report), so a rename
    // has to carry the bookkeeping over - otherwise the old name would look
    // inactive and be dropped while a duplicate is fetched for the new one.
    l.on('InputNameChanged', function (data) {
      var c = self.findChannel(data.oldInputName)
      if (c) {
        c.inputName = data.inputName
        c.view.destroy()
        c.view = self.makeView(c)
      }
      if (data.oldInputName in self.latestLevels) {
        self.latestLevels[data.inputName] = self.latestLevels[data.oldInputName]
        delete self.latestLevels[data.oldInputName]
      }
      if (data.oldInputName in self.lastSeen) {
        self.lastSeen[data.inputName] = self.lastSeen[data.oldInputName]
        delete self.lastSeen[data.oldInputName]
      }
      if (self.specialNames[data.oldInputName]) self.refreshSpecialInputs()
      else self.renderChannels()
    })
    // High-volume event (~50 ms): needs the InputVolumeMeters subscription
    // requested on connect. Drives both the levels and which channels exist.
    l.on('InputVolumeMeters', function (data) { self.handleMeters(data) })
  }

  AudioMixer.prototype.makeView = function (c) {
    var self = this
    var view = new ChannelView({
      inputName: c.inputName,
      volumeDb: c.volumeDb,
      inputMuted: c.inputMuted,
      monitorType: c.monitorType,
      isGlobal: !!this.specialNames[c.inputName],
      onHide: function () {
        self.hiddenNames[c.inputName] = true
        self.saveHidden()
        self.renderChannels()
      }
    })
    return view
  }

  AudioMixer.prototype.handleMeters = function (data) {
    if (!data || !data.inputs || this.switchingCollection || this.destroyed) return
    var self = this
    var now = performance.now()
    var presentNames = {}
    var changed = false

    if (!this.ready) {
      this.ready = true
      this.renderChannels() // clears the "Loading…" message
    }

    data.inputs.forEach(function (input) {
      var name = input.inputName
      if (!name) return
      presentNames[name] = true
      self.lastSeen[name] = now
      var channel = self.findChannel(name)
      if (channel && input.inputUuid && channel.meterUuid && channel.meterUuid !== input.inputUuid) {
        // Same name, different input (removed and re-created, or a collection
        // switch we got no events for): its state is someone else's.
        self.removeChannel(name)
        if (!self.pendingNames[name]) self.addChannel(name, input.inputUuid)
        changed = true
      } else if (channel) {
        self.latestLevels[name] = input.inputLevelsMul
        changed = true
      } else if (!self.pendingNames[name] &&
        !(now - (self.failedAt[name] === undefined ? -Infinity : self.failedAt[name]) < RETRY_AFTER_MS)) {
        self.addChannel(name, input.inputUuid)
      }
    })

    // A channel missing from this batch has gone inactive: clear its stale
    // level, and drop the channel itself once it stays gone past the grace
    // period.
    this.channels.slice().forEach(function (c) {
      var name = c.inputName
      if (presentNames[name]) return
      if (name in self.latestLevels) {
        delete self.latestLevels[name]
        changed = true
      }
      if (now - (self.lastSeen[name] || 0) > REMOVE_AFTER_MS) {
        self.removeChannel(name)
        changed = true
      }
    })

    if (changed) this.scheduleLevelsFlush()
  }

  AudioMixer.prototype.destroy = function () {
    this.destroyed = true
    clearTimeout(this.readyTimeout)
    if (this.rafHandle !== null) cancelAnimationFrame(this.rafHandle)
    this.listeners.clear()
    this.channels.forEach(function (c) { c.view.destroy() })
    this.masterMeter.destroy()
    this.$root.remove()
  }

  global.AudioMixer = AudioMixer
})(jQuery, window)
