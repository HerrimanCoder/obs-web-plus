/*
 * Shared constants and pure helpers for the audio mixer.
 * Kept separate from obs-client.js (connection concerns) and the UI scripts.
 */
(function (global) {
  'use strict'

  // Matches the value restrictions documented for SetInputVolume's
  // `inputVolumeDb` field in the obs-websocket protocol (>= -100, <= 26).
  var MIN_VOLUME_DB = -100
  var MAX_VOLUME_DB = 26

  // VU meter scale + colour-zone thresholds, matching OBS Studio's own mixer
  // meter defaults - not the fader range above, which is a wider scale.
  var METER_FLOOR_DB = -60 // meter shows nothing below this
  var METER_WARNING_DB = -20 // green -> yellow
  var METER_ERROR_DB = -9 // yellow -> red
  var METER_CLIP_DB = 0 // red -> clip

  // The clip indicator latches until tapped, but clears itself after a while
  // so it can't stay lit forever unnoticed.
  var CLIP_AUTO_RESET_MS = 60000

  // Audio monitoring types as obs-websocket names them. MONITOR_ONLY is
  // deliberately never offered by the UI: it silently removes the source from
  // the stream/recording while it keeps playing locally, with no other visual
  // indicator (unlike mute). The UI only toggles NONE <-> MONITOR_AND_OUTPUT.
  var MONITOR_TYPE_NONE = 'OBS_MONITORING_TYPE_NONE'
  var MONITOR_TYPE_MONITOR_ONLY = 'OBS_MONITORING_TYPE_MONITOR_ONLY'
  var MONITOR_TYPE_MONITOR_AND_OUTPUT = 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT'

  function meterDbToPercent (db) {
    var clamped = Math.min(METER_CLIP_DB, Math.max(METER_FLOOR_DB, db))
    return ((clamped - METER_FLOOR_DB) / (METER_CLIP_DB - METER_FLOOR_DB)) * 100
  }

  function mulToMeterDb (mul) {
    if (!mul || mul <= 0) return METER_FLOOR_DB
    return Math.max(METER_FLOOR_DB, 20 * Math.log10(mul))
  }

  // Approximates a combined "master mix" meter from every channel's levels.
  // obs-websocket reports levels per input only (never a combined bus), and
  // only already-reduced magnitude/peak scalars, so an exact reconstruction is
  // impossible. Independent audio sources combine as root-sum-square, not as a
  // linear sum (which would only hold if every source were perfectly in
  // phase), so that's what is used here for both magnitude and peak. Muted
  // sources are already zeroed by obs-websocket itself. Per-source track
  // routing is not taken into account.
  //
  // levelsByName[name] is an array (one entry per audio channel) of
  // [magnitudeMul, peakMul, inputPeakMul].
  function sumMasterLevels (channelNames, levelsByName) {
    var maxChannels = 1
    channelNames.forEach(function (name) {
      var lv = levelsByName[name]
      if (lv && lv.length > maxChannels) maxChannels = lv.length
    })

    var sums = []
    for (var i = 0; i < maxChannels; i++) sums.push([0, 0])

    channelNames.forEach(function (name) {
      var lv = levelsByName[name]
      if (!lv || !lv.length) return
      for (var c = 0; c < maxChannels; c++) {
        var entry = lv[Math.min(c, lv.length - 1)]
        sums[c][0] += entry[0] * entry[0]
        sums[c][1] += entry[1] * entry[1]
      }
    })

    // Index 2 is the fader-independent "raw" peak used for clip detection. A
    // master meter has no fader, so it just repeats the combined peak.
    return sums.map(function (pair) {
      var peak = Math.sqrt(pair[1])
      return [Math.sqrt(pair[0]), peak, peak]
    })
  }

  global.ObsAudio = {
    MIN_VOLUME_DB: MIN_VOLUME_DB,
    MAX_VOLUME_DB: MAX_VOLUME_DB,
    METER_FLOOR_DB: METER_FLOOR_DB,
    METER_WARNING_DB: METER_WARNING_DB,
    METER_ERROR_DB: METER_ERROR_DB,
    METER_CLIP_DB: METER_CLIP_DB,
    CLIP_AUTO_RESET_MS: CLIP_AUTO_RESET_MS,
    MONITOR_TYPE_NONE: MONITOR_TYPE_NONE,
    MONITOR_TYPE_MONITOR_ONLY: MONITOR_TYPE_MONITOR_ONLY,
    MONITOR_TYPE_MONITOR_AND_OUTPUT: MONITOR_TYPE_MONITOR_AND_OUTPUT,
    meterDbToPercent: meterDbToPercent,
    mulToMeterDb: mulToMeterDb,
    sumMasterLevels: sumMasterLevels
  }
})(window)
