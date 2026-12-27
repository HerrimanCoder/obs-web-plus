/*
 * SceneItemsPanel: a slide-in drawer listing the items of the Program (live)
 * scene or of Studio Mode's Preview scene, each with a show/hide toggle.
 * Only top-level items are listed (not items nested inside groups).
 */
(function ($, global) {
  'use strict'

  var sendCommand = ObsWeb.sendCommand

  // opts: mode ('program' | 'preview'), side ('left' | 'right'), onClose()
  function SceneItemsPanel (opts) {
    var self = this
    this.opts = $.extend({ mode: 'program', side: 'right', onClose: null }, opts)
    this.isPreview = this.opts.mode === 'preview'
    this.sceneName = ''
    this.items = []
    this.loading = false
    this.refreshToken = 0
    this.isOpen = false
    this.destroyed = false
    this.listeners = ObsWeb.listeners()

    this.$scrim = $('<div class="scene-items-scrim" aria-hidden="true">')
      .on('click', function () { self.close() })
      .appendTo(document.body)

    this.$panel = $('<aside class="scene-items-panel" aria-label="Scene items" inert>')
      .addClass(this.opts.side === 'left' ? 'from-left' : 'from-right')
      .appendTo(document.body)

    var $banner = $('<div class="scene-items-banner">')
      .addClass(this.isPreview ? 'is-preview' : 'is-live')
    $('<span class="scene-items-banner-label">').text(this.isPreview ? 'Preview' : 'Live').appendTo($banner)
    var $close = $('<button type="button" class="scene-items-close" title="Close" aria-label="Close scene items panel">')
      .on('click', function () { self.close() })
    $('<span class="icon" data-icon="close">').appendTo($close)
    $close.appendTo($banner)

    this.$sceneName = $('<p class="scene-items-scene-name">').prop('hidden', true)
    $('<div class="scene-items-header">').append($banner, this.$sceneName).appendTo(this.$panel)
    this.$body = $('<div class="scene-items-body">').appendTo(this.$panel)
    Icons.apply(this.$panel)

    this.onKeydown = function (e) {
      if (e.key === 'Escape' && self.isOpen) self.close()
    }
    $(document).on('keydown', this.onKeydown)

    this.bindEvents()
    this.render()
    this.loadCurrentScene()
  }

  SceneItemsPanel.prototype.bindEvents = function () {
    var self = this
    var l = this.listeners

    l.on(this.isPreview ? 'CurrentPreviewSceneChanged' : 'CurrentProgramSceneChanged', function (data) {
      self.setScene(data.sceneName || '')
    })
    ;['SceneItemCreated', 'SceneItemRemoved', 'SceneItemListReindexed'].forEach(function (eventName) {
      l.on(eventName, function (data) {
        if (data.sceneName === self.sceneName) self.refreshItems()
      })
    })
    l.on('SceneItemEnableStateChanged', function (data) {
      if (data.sceneName !== self.sceneName) return
      self.items.forEach(function (item) {
        if (item.sceneItemId === data.sceneItemId) item.sceneItemEnabled = data.sceneItemEnabled
      })
      self.render()
    })
    l.on('StudioModeStateChanged', function (data) {
      if (!self.isPreview) return
      if (data.studioModeEnabled) self.loadCurrentScene()
      else {
        self.setScene('')
        self.close()
      }
    })
  }

  SceneItemsPanel.prototype.loadCurrentScene = async function () {
    // GetCurrentPreviewScene only works while Studio Mode is on; sendCommand
    // logs the failure and returns {} otherwise, leaving the scene empty.
    var data = await sendCommand(this.isPreview ? 'GetCurrentPreviewScene' : 'GetCurrentProgramScene')
    if (this.destroyed) return
    this.setScene((this.isPreview ? data.currentPreviewSceneName : data.currentProgramSceneName) || '')
  }

  // Clears the list immediately, before the async refresh resolves: a
  // scene item id is only unique within its own scene, so a click landing on
  // the previous scene's rows could otherwise toggle an unrelated item.
  SceneItemsPanel.prototype.setScene = function (name) {
    this.sceneName = name
    this.items = []
    this.refreshToken++
    this.$sceneName.text(name).prop('hidden', !name)
    this.render()
    if (name) this.refreshItems()
  }

  SceneItemsPanel.prototype.refreshItems = async function () {
    var token = ++this.refreshToken
    this.loading = true
    this.render()
    var data = await sendCommand('GetSceneItemList', { sceneName: this.sceneName })
    if (token !== this.refreshToken || this.destroyed) return // superseded
    this.items = (data.sceneItems || [])
      .slice()
      .sort(function (a, b) { return a.sceneItemIndex - b.sceneItemIndex })
      .map(function (item) {
        return {
          sceneItemId: item.sceneItemId,
          sourceName: item.sourceName,
          sceneItemEnabled: !!item.sceneItemEnabled
        }
      })
    this.loading = false
    this.render()
  }

  SceneItemsPanel.prototype.render = function () {
    var self = this
    this.$body.empty()

    if (this.loading && this.items.length === 0) {
      $('<p class="has-text-grey">').text('Loading…').appendTo(this.$body)
      return
    }
    if (this.items.length === 0) {
      $('<p class="has-text-grey">').text('No items in this scene.').appendTo(this.$body)
      return
    }

    var $list = $('<ul class="scene-items-list">').appendTo(this.$body)
    this.items.forEach(function (item) {
      var label = (item.sceneItemEnabled ? 'Hide ' : 'Show ') + item.sourceName
      var $li = $('<li class="scene-items-item">')
        .toggleClass('is-inactive', !item.sceneItemEnabled)
        .appendTo($list)
      $('<span class="scene-items-name">').attr('title', item.sourceName).text(item.sourceName).appendTo($li)
      var $eye = $('<button type="button" class="scene-items-eye">')
        .toggleClass('is-active', item.sceneItemEnabled)
        .attr({ title: item.sceneItemEnabled ? 'Hide' : 'Show', 'aria-label': label, 'aria-pressed': item.sceneItemEnabled })
        .on('click', function () {
          sendCommand('SetSceneItemEnabled', {
            sceneName: self.sceneName,
            sceneItemId: item.sceneItemId,
            sceneItemEnabled: !item.sceneItemEnabled
          })
        })
        .appendTo($li)
      var $icon = $('<span class="icon">').appendTo($eye)
      Icons.set($icon, item.sceneItemEnabled ? 'eye' : 'eye-off')
    })
  }

  SceneItemsPanel.prototype.setOpen = function (open) {
    this.isOpen = !!open
    this.$scrim.toggleClass('is-open', this.isOpen)
    this.$panel.toggleClass('is-open', this.isOpen).prop('inert', !this.isOpen)
  }

  SceneItemsPanel.prototype.close = function () {
    if (!this.isOpen) return
    this.setOpen(false)
    if (this.opts.onClose) this.opts.onClose()
  }

  SceneItemsPanel.prototype.destroy = function () {
    this.destroyed = true
    this.listeners.clear()
    $(document).off('keydown', this.onKeydown)
    this.$scrim.remove()
    this.$panel.remove()
  }

  global.SceneItemsPanel = SceneItemsPanel
})(jQuery, window)
