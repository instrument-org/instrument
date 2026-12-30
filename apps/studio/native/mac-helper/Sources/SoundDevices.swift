import CoreAudio
import Foundation

// The speakers sound plays through and the microphone it is recorded with,
// as Sound in System Settings has them under Output and Input. Reading and
// setting them asks macOS for nothing.

func soundAddress(
  _ selector: AudioObjectPropertySelector,
  _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(
    mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

let soundSystem = AudioObjectID(kAudioObjectSystemObject)

/// A number one of CoreAudio's objects has, nil where it has none.
func soundNumber(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress) -> UInt32? {
  var address = address
  var value: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr
    ? value : nil
}

/// A text one of CoreAudio's objects has, nil where it has none.
func soundText(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
  var address = soundAddress(selector)
  var value: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr else {
    return nil
  }
  return value?.takeRetainedValue() as String?
}

/// Which way a device's sound goes, with what CoreAudio names it by.
enum SoundDirection: String {
  case output, input

  var defaultDevice: AudioObjectPropertyAddress {
    soundAddress(
      self == .output
        ? kAudioHardwarePropertyDefaultOutputDevice : kAudioHardwarePropertyDefaultInputDevice)
  }

  var scope: AudioObjectPropertyScope {
    self == .output ? kAudioObjectPropertyScopeOutput : kAudioObjectPropertyScopeInput
  }
}

struct SoundDevice {
  let id: AudioObjectID
  let name: String
  let uid: String
}

/// Every device that can be the Mac's own for a direction, as Sound lists them.
func soundDevices(_ direction: SoundDirection) -> [SoundDevice] {
  var address = soundAddress(kAudioHardwarePropertyDevices)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(soundSystem, &address, 0, nil, &size) == noErr else {
    fail("Could not list the sound devices.")
  }
  var ids = [AudioObjectID](
    repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(soundSystem, &address, 0, nil, &size, &ids) == noErr else {
    fail("Could not list the sound devices.")
  }
  return ids.prefix(Int(size) / MemoryLayout<AudioObjectID>.size).compactMap { id in
    let canBeDefault = soundAddress(
      kAudioDevicePropertyDeviceCanBeDefaultDevice, direction.scope)
    guard soundNumber(id, canBeDefault) == 1,
      soundNumber(id, soundAddress(kAudioDevicePropertyIsHidden)) != 1,
      let name = soundText(id, kAudioObjectPropertyName),
      let uid = soundText(id, kAudioDevicePropertyDeviceUID)
    else { return nil }
    return SoundDevice(id: id, name: name, uid: uid)
  }
}

/// The devices of one direction, and the one in use by its `uid`.
func soundDevicesAnswer(_ direction: SoundDirection) -> [String: Any] {
  let devices = soundDevices(direction)
  let now = soundNumber(soundSystem, direction.defaultDevice)
  return [
    "devices": devices.map { ["name": $0.name, "uid": $0.uid] },
    "now": devices.first { $0.id == now }?.uid ?? NSNull(),
  ]
}

func setSoundDevice(_ direction: SoundDirection, uid: String) {
  guard let device = soundDevices(direction).first(where: { $0.uid == uid }) else {
    fail("That sound device is no longer connected.")
  }
  var address = direction.defaultDevice
  var id = device.id
  let answer = AudioObjectSetPropertyData(
    soundSystem, &address, 0, nil, UInt32(MemoryLayout<AudioObjectID>.size), &id)
  if answer != noErr { fail("macOS refused \(device.name) (\(answer)).") }
}
