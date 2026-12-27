/*
 * Drop-down lists for switching OBS profile and scene collection.
 */
(function ($, global) {
  'use strict'

  var obs = ObsWeb.obs
  var sendCommand = ObsWeb.sendCommand

  // cfg: title, getCommand, listKey, currentKey, setCommand, setParam,
  //      currentEvent/currentEventKey, listEvent/listEventKey, onCurrentChanged
  function Select ($container, cfg) {
    var self = this
    this.cfg = cfg
    this.items = []
    this.current = ''
    this.destroyed = false
    this.listeners = ObsWeb.listeners()

    this.$select = $('<select>').attr('title', cfg.title).on('change', function () {
      var params = {}
      params[cfg.setParam] = $(this).val()
      sendCommand(cfg.setCommand, params)
    })
    $container.empty().append(this.$select)

    this.listeners.on(cfg.currentEvent, async function (data) {
      self.current = data[cfg.currentEventKey] || ''
      self.render()
      if (cfg.onCurrentChanged) await cfg.onCurrentChanged()
    })
    this.listeners.on(cfg.listEvent, function (data) {
      self.items = data[cfg.listEventKey] || []
      self.render()
    })

    this.load()
  }

  Select.prototype.load = async function () {
    var data = await sendCommand(this.cfg.getCommand)
    if (this.destroyed) return
    this.items = data[this.cfg.listKey] || []
    this.current = data[this.cfg.currentKey] || ''
    this.render()
  }

  Select.prototype.render = function () {
    var self = this
    this.$select.empty()
    this.items.forEach(function (item) {
      $('<option>').val(item).text(item).appendTo(self.$select)
    })
    this.$select.val(this.current)
  }

  Select.prototype.destroy = function () {
    this.destroyed = true
    this.listeners.clear()
    this.$select.remove()
  }

  function ProfileSelect ($container) {
    return new Select($container, {
      title: 'Change Profile',
      getCommand: 'GetProfileList',
      listKey: 'profiles',
      currentKey: 'currentProfileName',
      setCommand: 'SetCurrentProfile',
      setParam: 'profileName',
      currentEvent: 'CurrentProfileChanged',
      currentEventKey: 'profileName',
      listEvent: 'ProfileListChanged',
      listEventKey: 'profiles'
    })
  }

  function SceneCollectionSelect ($container) {
    return new Select($container, {
      title: 'Change Collection',
      getCommand: 'GetSceneCollectionList',
      listKey: 'sceneCollections',
      currentKey: 'currentSceneCollectionName',
      setCommand: 'SetCurrentSceneCollection',
      setParam: 'sceneCollectionName',
      currentEvent: 'CurrentSceneCollectionChanged',
      currentEventKey: 'sceneCollectionName',
      listEvent: 'SceneCollectionListChanged',
      listEventKey: 'sceneCollections',
      // OBS doesn't send the new scene list when the collection changes, so
      // fetch it and hand it to everything that listens for list changes.
      onCurrentChanged: async function () {
        obs.emit('SceneListChanged', await sendCommand('GetSceneList'))
      }
    })
  }

  global.ProfileSelect = ProfileSelect
  global.SceneCollectionSelect = SceneCollectionSelect
})(jQuery, window)
