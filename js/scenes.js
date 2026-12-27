/*
 * Scene buttons: SourceButton (one clickable tile), SceneSwitcher (the list of
 * scenes) and SourceSwitcher (a "(switch)" scene whose items are picked
 * visually by thumbnail).
 */
(function ($, global) {
  'use strict'

  var obs = ObsWeb.obs
  var sendCommand = ObsWeb.sendCommand

  // ------------------------------------------------------------------------
  // SourceButton
  // ------------------------------------------------------------------------

  // opts: name, buttonStyle ('text' | 'screenshot' | 'icon'), icon ('#colour'
  // or an image URL), isProgram, isPreview, img, onClick
  function SourceButton (opts) {
    var self = this
    this.opts = $.extend({
      name: '',
      buttonStyle: 'text',
      icon: '#ffffff',
      isProgram: false,
      isPreview: false,
      img: '',
      onClick: null
    }, opts)
    this.$el = $('<button type="button" class="source-button">').on('click', function () {
      if (self.opts.onClick) self.opts.onClick()
    })
    this.render()
  }

  SourceButton.prototype.update = function (props) {
    $.extend(this.opts, props)
    this.render()
  }

  SourceButton.prototype.render = function () {
    var o = this.opts
    var isIcon = o.buttonStyle === 'icon'
    this.$el
      .empty()
      .attr('title', o.name)
      .toggleClass('is-text', o.buttonStyle === 'text')
      .toggleClass('is-program', !!o.isProgram)
      .toggleClass('is-preview', !!o.isPreview)
      .toggleClass('with-icon', isIcon)

    var bgColor = ''
    var bgImage = ''
    if (isIcon) {
      if (String(o.icon).charAt(0) === '#') bgColor = o.icon
      else bgImage = 'url("' + String(o.icon).replace(/"/g, '%22') + '")'
    }
    this.$el.css({ 'background-color': bgColor, 'background-image': bgImage })

    if (o.img) {
      $('<img class="thumbnail">').attr({ src: o.img, alt: o.name }).appendTo(this.$el)
    }
    if (!isIcon) this.$el.append(document.createTextNode(o.name))
  }

  // ------------------------------------------------------------------------
  // SceneSwitcher
  // ------------------------------------------------------------------------

  // opts: buttonStyle, editable, onScenes(scenes)
  function SceneSwitcher ($container, opts) {
    this.opts = $.extend({ buttonStyle: 'text', editable: false, onScenes: null }, opts)
    this.scenes = []
    this.programScene = ''
    this.previewScene = ''
    this.isStudioMode = false
    this.sceneIcons = JSON.parse(window.localStorage.getItem('sceneIcons') || '{}')
    this.randomColors = {}
    this.destroyed = false
    this.listeners = ObsWeb.listeners()
    this.$list = $('<ol class="scene-list">').appendTo($container)

    this.bindEvents()
    this.load()
  }

  SceneSwitcher.prototype.load = async function () {
    var data = await sendCommand('GetSceneList')
    if (this.destroyed) return
    this.programScene = data.currentProgramSceneName || ''
    this.previewScene = data.currentPreviewSceneName || ''
    this.scenes = data.scenes || []
    this.notifyScenes()
    this.render()

    data = await sendCommand('GetStudioModeEnabled')
    if (this.destroyed) return
    if (data && data.studioModeEnabled) {
      this.isStudioMode = true
      this.previewScene = data.currentPreviewSceneName || ''
      this.render()
    }
  }

  SceneSwitcher.prototype.bindEvents = function () {
    var self = this
    var l = this.listeners

    l.on('StudioModeStateChanged', function (data) {
      self.isStudioMode = data.studioModeEnabled
      self.previewScene = self.programScene
      self.render()
    })
    l.on('SceneListChanged', function (data) {
      if (!data || !data.scenes) return
      self.scenes = data.scenes
      self.notifyScenes()
      self.render()
    })
    l.on('SceneNameChanged', function (data) {
      self.scenes.forEach(function (scene) {
        if (scene.sceneName === data.oldSceneName) scene.sceneName = data.sceneName
      })
      if (self.sceneIcons[data.oldSceneName] !== undefined) {
        self.sceneIcons[data.sceneName] = self.sceneIcons[data.oldSceneName]
        self.saveIcons()
      }
      self.notifyScenes()
      self.render()
    })
    l.on('CurrentProgramSceneChanged', function (data) {
      self.programScene = data.sceneName || ''
      self.renderUnlessEditing()
    })
    l.on('CurrentPreviewSceneChanged', function (data) {
      self.previewScene = data.sceneName
      self.renderUnlessEditing()
    })
  }

  SceneSwitcher.prototype.notifyScenes = function () {
    if (this.opts.onScenes) this.opts.onScenes(this.scenes)
  }

  SceneSwitcher.prototype.saveIcons = function () {
    window.localStorage.setItem('sceneIcons', JSON.stringify(this.sceneIcons))
  }

  SceneSwitcher.prototype.setOptions = function (opts) {
    $.extend(this.opts, opts)
    this.render()
  }

  // Re-rendering while the rename/icon fields are in use would drop focus.
  SceneSwitcher.prototype.renderUnlessEditing = function () {
    if (!this.opts.editable) this.render()
  }

  SceneSwitcher.prototype.colorFor = function (name) {
    if (!this.randomColors[name]) {
      var n = Math.floor(Math.random() * 16777215).toString(16)
      this.randomColors[name] = '#' + ('000000' + n).slice(-6)
    }
    return this.randomColors[name]
  }

  SceneSwitcher.prototype.render = function () {
    var self = this
    var editable = this.opts.editable
    var buttonStyle = this.opts.buttonStyle

    this.$list
      .empty()
      .toggleClass('is-column', editable)
      .toggleClass('with-icon', buttonStyle === 'icon')

    if (editable) {
      this.scenes.slice().reverse().forEach(function (scene) {
        var $li = $('<li>').appendTo(self.$list)
        $('<label class="field-label">').text('Name').appendTo($li)
        $('<input type="text" class="input">')
          .val(scene.sceneName)
          .on('change', function () {
            sendCommand('SetSceneName', { sceneName: scene.sceneName, newSceneName: $(this).val() })
          })
          .appendTo($li)
        $('<label class="field-label">').text('Icon').appendTo($li)
        $('<input type="text" class="input">')
          .val(self.sceneIcons[scene.sceneName] || '')
          .on('change', function () {
            self.sceneIcons[scene.sceneName] = $(this).val()
            self.saveIcons()
          })
          .appendTo($li)
      })
      return
    }

    // OBS lists scenes bottom-up; "(hidden)" scenes are not shown.
    this.scenes
      .filter(function (scene) { return scene.sceneName.indexOf('(hidden)') === -1 })
      .reverse()
      .forEach(function (scene) {
        var button = new SourceButton({
          name: scene.sceneName,
          buttonStyle: buttonStyle,
          isProgram: self.programScene === scene.sceneName,
          isPreview: self.previewScene === scene.sceneName,
          icon: self.sceneIcons[scene.sceneName] || self.colorFor(scene.sceneName),
          onClick: function () {
            sendCommand(
              self.isStudioMode ? 'SetCurrentPreviewScene' : 'SetCurrentProgramScene',
              { sceneName: scene.sceneName }
            )
          }
        })
        $('<li>').append(button.$el).appendTo(self.$list)
      })
  }

  SceneSwitcher.prototype.destroy = function () {
    this.destroyed = true
    this.listeners.clear()
    this.$list.remove()
  }

  // ------------------------------------------------------------------------
  // SourceSwitcher
  // ------------------------------------------------------------------------

  // opts: name (scene name), imageFormat, buttonStyle
  function SourceSwitcher ($container, opts) {
    var self = this
    this.opts = $.extend({ name: '', imageFormat: 'jpg', buttonStyle: 'screenshot' }, opts)
    this.items = []
    this.buttons = {} // sceneItemId -> SourceButton
    this.currentItemId = ''
    this.screenshottedIds = {}
    this.destroyed = false
    this.listeners = ObsWeb.listeners()

    this.$root = $('<div class="source-switcher">').appendTo($container)
    this.$list = $('<ol class="source-list">').appendTo(this.$root)
    $('<button type="button" class="btn">')
      .text('Load missing thumbnails')
      .on('click', function () { self.loadMissingScreenshots() })
      .appendTo(this.$root)

    this.bindEvents()
    this.refreshItems()
  }

  SourceSwitcher.prototype.findItem = function (id) {
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].sceneItemId === id) return this.items[i]
    }
    return null
  }

  SourceSwitcher.prototype.bindEvents = function () {
    var self = this
    var l = this.listeners

    l.on('SceneItemEnableStateChanged', async function (data) {
      if (data.sceneName !== self.opts.name) return
      var item = self.findItem(data.sceneItemId)
      if (!item) return
      item.sceneItemEnabled = data.sceneItemEnabled
      self.updateButton(item)
      if (item.sceneItemEnabled && !item.img) {
        item.img = await self.getItemScreenshot(item)
        if (self.destroyed) return
        self.updateButton(item)
        // This item was only switched on briefly to take its thumbnail
        // (see loadMissingScreenshots) - switch it back off.
        if (self.screenshottedIds[item.sceneItemId]) {
          delete self.screenshottedIds[item.sceneItemId]
          await sendCommand('SetSceneItemEnabled', {
            sceneName: self.opts.name,
            sceneItemId: item.sceneItemId,
            sceneItemEnabled: false
          })
        }
      }
    })

    ;['SceneItemListReindexed', 'SceneItemCreated', 'SceneItemRemoved'].forEach(function (eventName) {
      l.on(eventName, function (data) {
        if (data.sceneName === self.opts.name) self.refreshItems()
      })
    })
  }

  SourceSwitcher.prototype.updateButton = function (item) {
    var button = this.buttons[item.sceneItemId]
    if (button) button.update({ isProgram: item.sceneItemEnabled, img: item.img })
  }

  SourceSwitcher.prototype.refreshItems = async function () {
    var self = this
    var data = await sendCommand('GetSceneItemList', { sceneName: this.opts.name })
    if (this.destroyed) return

    var oldImages = {}
    this.items.forEach(function (item) { oldImages[item.sceneItemId] = item.img })

    this.items = data.sceneItems || this.items
    this.items.forEach(function (item) {
      if (!item.img) item.img = oldImages[item.sceneItemId]
      if (item.sceneItemEnabled) self.currentItemId = item.sceneItemId
    })
    this.renderList()

    for (var i = 0; i < this.items.length; i++) {
      var item = this.items[i]
      if (item.img) continue
      item.img = await this.getItemScreenshot(item)
      if (this.destroyed) return
      this.updateButton(item)
    }
  }

  SourceSwitcher.prototype.renderList = function () {
    var self = this
    this.$list.empty()
    this.buttons = {}
    this.items.forEach(function (item) {
      var button = new SourceButton({
        name: item.sourceName,
        buttonStyle: self.opts.buttonStyle,
        isProgram: item.sceneItemEnabled,
        img: item.img,
        onClick: function () { self.selectItem(item.sceneItemId) }
      })
      self.buttons[item.sceneItemId] = button
      $('<li>').append(button.$el).appendTo(self.$list)
    })
  }

  // Enable the clicked item, then disable the one that was showing before.
  SourceSwitcher.prototype.selectItem = async function (itemId) {
    var name = this.opts.name
    await sendCommand('SetSceneItemEnabled', { sceneName: name, sceneItemId: itemId, sceneItemEnabled: true })
    if (this.currentItemId !== itemId) {
      await sendCommand('SetSceneItemEnabled', {
        sceneName: name,
        sceneItemId: this.currentItemId,
        sceneItemEnabled: false
      })
    }
    this.currentItemId = itemId
  }

  SourceSwitcher.prototype.getItemScreenshot = async function (item) {
    if (item.img) return item.img
    var retry = item.sceneItemEnabled ? 3 : 1
    while (retry--) {
      // Random pause to avoid a burst of thumbnail rendering in OBS.
      await new Promise(function (resolve) { setTimeout(resolve, Math.random() * 500 + 100) })
      if (this.destroyed) return undefined
      var data = await sendCommand('GetSourceScreenshot', {
        sourceName: item.sourceName,
        imageFormat: this.opts.imageFormat,
        imageWidth: 192,
        imageHeight: 108
      })
      if (data && data.imageData) return data.imageData
    }
    return undefined
  }

  // Sources that are switched off can't be captured, so briefly switch them
  // on; the enable-state handler above takes the thumbnail and switches them
  // back off again.
  SourceSwitcher.prototype.loadMissingScreenshots = async function () {
    for (var i = 0; i < this.items.length; i++) {
      var item = this.items[i]
      if (item.img) continue
      await sendCommand('SetSceneItemEnabled', {
        sceneName: this.opts.name,
        sceneItemId: item.sceneItemId,
        sceneItemEnabled: true
      })
      this.screenshottedIds[item.sceneItemId] = true
    }
  }

  SourceSwitcher.prototype.destroy = function () {
    this.destroyed = true
    this.listeners.clear()
    this.$root.remove()
  }

  global.SourceButton = SourceButton
  global.SceneSwitcher = SceneSwitcher
  global.SourceSwitcher = SourceSwitcher
})(jQuery, window)
