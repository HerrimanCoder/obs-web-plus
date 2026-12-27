/*
 * ProgramPreview: live Program (and, in Studio Mode, Preview) pictures,
 * refreshed once a second from OBS screenshots, plus the Studio Mode
 * transition buttons.
 */
(function ($, global) {
  'use strict'

  var sendCommand = ObsWeb.sendCommand

  // opts: imageFormat
  function ProgramPreview ($container, opts) {
    this.opts = $.extend({ imageFormat: 'jpg' }, opts)
    this.isStudioMode = false
    this.programScene = ''
    this.previewScene = ''
    this.transitions = []
    this.programSrc = ''
    this.previewSrc = ''
    this.screenshotInFlight = false
    this.screenshotPending = false
    this.interval = null
    this.destroyed = false
    this.listeners = ObsWeb.listeners()

    this.$root = $('<div class="preview-columns">').appendTo($container)
    this.bindEvents()
    this.init()
  }

  ProgramPreview.prototype.init = async function () {
    var data = await sendCommand('GetCurrentProgramScene')
    if (this.destroyed) return
    this.programScene = data.currentProgramSceneName || ''

    data = await sendCommand('GetStudioModeEnabled')
    if (this.destroyed) return
    if (data && data.studioModeEnabled) {
      this.isStudioMode = true
      data = await sendCommand('GetCurrentPreviewScene')
      if (this.destroyed) return
      this.previewScene = data.currentPreviewSceneName || ''
    }

    await this.loadTransitions()
    if (this.destroyed) return

    this.layout()
    this.getScreenshot()
    this.interval = setInterval(this.getScreenshot.bind(this), 1000)
  }

  ProgramPreview.prototype.loadTransitions = async function () {
    var data = await sendCommand('GetSceneTransitionList')
    if (this.destroyed) return
    this.transitions = data.transitions || []
  }

  ProgramPreview.prototype.bindEvents = function () {
    var self = this
    var l = this.listeners

    l.on('StudioModeStateChanged', async function (data) {
      self.isStudioMode = data.studioModeEnabled
      if (self.isStudioMode) {
        self.previewScene = self.programScene
        await self.loadTransitions()
      }
      self.layout()
      self.getScreenshot()
    })
    l.on('CurrentPreviewSceneChanged', function (data) {
      self.previewScene = data.sceneName
      self.getScreenshot()
    })
    l.on('CurrentProgramSceneChanged', function (data) {
      self.programScene = data.sceneName
      self.getScreenshot()
    })
    l.on('SceneNameChanged', function (data) {
      if (data.oldSceneName === self.programScene) self.programScene = data.sceneName
      if (data.oldSceneName === self.previewScene) self.previewScene = data.sceneName
    })
  }

  // (Re)builds the pictures for the current mode. Previous frames are put
  // straight back so a layout change doesn't flash empty.
  ProgramPreview.prototype.layout = function () {
    var self = this
    this.$root.empty()
    this.$program = null
    this.$preview = null

    function column () {
      return $('<div class="preview-column">').appendTo(self.$root)
    }

    if (this.isStudioMode) {
      var $left = column()
      $('<div class="pane-label is-preview">').text('Preview').appendTo($left)
      this.$preview = $('<img class="preview-image pane-image is-preview" alt="Preview">')
        .attr('src', this.previewSrc || null).appendTo($left)

      var $middle = column().addClass('is-narrow')
      this.transitions.forEach(function (transition) {
        $('<button type="button" class="btn is-info transition-button">')
          .text(transition.transitionName)
          .on('click', async function () {
            await sendCommand('SetCurrentSceneTransition', { transitionName: transition.transitionName })
            await sendCommand('TriggerStudioModeTransition')
          })
          .appendTo($middle)
      })

      var $right = column()
      $('<div class="pane-label is-program">').text('Program (Live)').appendTo($right)
      this.$program = $('<img class="preview-image pane-image is-program" alt="Program">')
        .attr('src', this.programSrc || null).appendTo($right)
    } else {
      this.$program = $('<img class="preview-image" alt="Program">')
        .attr('src', this.programSrc || null).appendTo(column())
    }
  }

  // Guards against overlapping requests: this is driven by a 1s timer AND by
  // scene changes, and each call can take two round trips. Overlapping calls
  // could land out of order and show a stale picture, so calls that arrive
  // while one is running are coalesced into a single extra pass afterwards.
  ProgramPreview.prototype.getScreenshot = async function () {
    if (this.destroyed || !this.programScene) return
    if (this.screenshotInFlight) {
      this.screenshotPending = true
      return
    }
    this.screenshotInFlight = true
    try {
      do {
        this.screenshotPending = false

        // Fetched in parallel. The preview is only fetched separately when it
        // differs from the program scene; otherwise the program frame is
        // reused for it.
        var wantsPreview = this.isStudioMode && this.previewScene && this.previewScene !== this.programScene
        var shots = await Promise.all([
          this.shot(this.programScene),
          wantsPreview ? this.shot(this.previewScene) : Promise.resolve(null)
        ])
        if (this.destroyed) return
        var programData = shots[0]
        var previewData = shots[1]

        if (programData && programData.imageData) {
          this.programSrc = programData.imageData
          if (this.$program) this.$program.attr('src', this.programSrc)
        }
        if (this.isStudioMode) {
          var active = wantsPreview ? previewData : programData
          if (active && active.imageData) {
            this.previewSrc = active.imageData
            if (this.$preview) this.$preview.attr('src', this.previewSrc)
          }
        }
      } while (this.screenshotPending)
    } finally {
      this.screenshotInFlight = false
    }
  }

  ProgramPreview.prototype.shot = function (sourceName) {
    return sendCommand('GetSourceScreenshot', {
      sourceName: sourceName,
      imageFormat: this.opts.imageFormat,
      imageWidth: 960,
      imageHeight: 540
    })
  }

  ProgramPreview.prototype.destroy = function () {
    this.destroyed = true
    clearInterval(this.interval)
    this.listeners.clear()
    this.$root.remove()
  }

  global.ProgramPreview = ProgramPreview
})(jQuery, window)
