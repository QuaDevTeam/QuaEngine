extends "res://addons/quaengine/host.gd"

# Live effects run on tracks of every format, with and without a placement. Their echoes
# outlast the source, and looping, speed and pause work as in Godot's own players.
# `pnpm --dir demo test:godot:audio` runs it. It needs no window.

const LOWPASS := 1
const ECHO := 11

var capture := AudioEffectCapture.new()

func _ready() -> void:
	nodes["root"] = self
	if not ClassDB.class_exists("QuaAudioTrack"):
		GDExtensionManager.load_extension("res://addons/quaengine/quaengine.gdextension")
	AudioServer.add_bus_effect(0, capture)
	var tone := AudioStreamWAV.new()
	tone.format = AudioStreamWAV.FORMAT_16_BITS
	tone.mix_rate = 24000
	var bytes := PackedByteArray()
	bytes.resize(24000 * 2)
	for frame in 24000: bytes.encode_s16(frame * 2, int(sin(frame * TAU / 6.0) * 12000.0))
	tone.data = bytes
	resources["tone"] = tone
	var file := FileAccess.get_file_as_bytes("res://.audio-smoke/tone.mp3")
	var mp3 := _create_resource({"id": "mp3", "kind": "audio"}, file)
	if mp3.has("error"): return _finish(str(mp3.error))

	# 4 kHz behind a filter at 300 Hz, on a track without a placement.
	_audio_call("audio_create", {"id": "muffled", "resource": "tone", "options": {"loop": true}})
	_effects("muffled", [[LOWPASS, 300.0, 4.0]])
	_audio_call("audio_play", {"id": "muffled"})
	var muffled := await _level()
	_effects("muffled", [])
	var clean := await _level()
	if clean.x < 0.3 or absf(clean.x - clean.y) > 0.001: return _finish("The clean track plays at %s" % clean)
	if muffled.x > clean.x / 50.0: return _finish("The effect does not reach the track: %s of %s" % [muffled, clean])
	_effects("muffled", [[LOWPASS, 300.0, 4.0]])
	var again := await _level()
	if again.x > clean.x / 50.0: return _finish("A playing track does not take the effect: %s" % again)
	# The loop is a second long.
	await get_tree().create_timer(0.5).timeout
	if events.size() > 0: return _finish("A looped track ended")
	_audio_call("audio_loop", {"id": "muffled", "value": false})
	await _ended("muffled")
	_dispose("muffled")

	# An effect that joins later goes on where the track was, also at another speed.
	_audio_call("audio_create", {"id": "late", "resource": "tone", "options": {"playbackRate": 2.0}})
	var from := Time.get_ticks_msec()
	_audio_call("audio_play", {"id": "late"})
	await get_tree().create_timer(0.2).timeout
	_effects("late", [[LOWPASS, 8000.0, 2.0]])
	if _position("late") < 200.0: return _finish("The track started again for its effect")
	_audio_call("audio_pause", {"id": "late"})
	await get_tree().create_timer(0.1).timeout
	var paused := _position("late")
	await get_tree().create_timer(0.3).timeout
	if _position("late") != paused: return _finish("A paused track goes on")
	_audio_call("audio_play", {"id": "late"})
	await _ended("late")
	var lasted := Time.get_ticks_msec() - from
	if lasted > 1100: return _finish("A second at double speed and a pause of 0.4 s took %d ms" % lasted)
	_dispose("late")

	# MP3 gets a placement and an echo.
	_audio_call("audio_create", {"id": "echo", "resource": "mp3", "options": {"spatial": {"enabled": true, "x": -2.0, "z": 0.0}}})
	_effects("echo", [[ECHO, 400.0, -3.0, 3.0]])
	_audio_call("audio_play", {"id": "echo"})
	var placed := await _level()
	if placed.x < placed.y * 1.2: return _finish("The MP3 is not on the left: %s" % placed)
	await _ended("echo")
	_dispose("echo")
	if audio_tails.size() != 1: return _finish("A disposed track lost its echo")
	from = Time.get_ticks_msec()
	await get_tree().create_timer(0.4).timeout
	var echo := await _level()
	if echo.x < 0.01: return _finish("The echo is silent: %s" % echo)
	while not audio_tails.is_empty():
		if Time.get_ticks_msec() - from > 4000: return _finish("The echo never ends")
		await get_tree().process_frame
	var rang := Time.get_ticks_msec() - from
	if rang < 900: return _finish("The echo ended after %d ms" % rang)
	print("Godot audio effects smoke passed; clean %.3f, muffled %.5f, the echo rang for %d ms" % [clean.x, muffled.x, rang])
	_finish()

func _process(_delta: float) -> void:
	_pump_live_audio()

## The layout of TrackEffect::from_packed: one effect of steps with fixed values, as JSON from the script.
func _effects(id: String, steps: Array) -> void:
	var value := [1908180471, 0]
	if steps.size() > 0:
		value = [1908180471, 1, 2367110464, 0, 0, 0, 1, 0, steps.size()]
		for step in steps:
			value.append(step[0])
			for field in step.slice(1): value.append_array([-1, field, field])
	_call("audio_effects", JSON.parse_string(JSON.stringify({"id": id, "value": value})))

func _position(id: String) -> float:
	return _audio_call("audio_position", {"id": id}).value

## Loudest sample of both channels in 0.1 s, once the buffer of the generator is through.
func _level() -> Vector2:
	await get_tree().create_timer(0.3).timeout
	capture.clear_buffer()
	await get_tree().create_timer(0.1).timeout
	var level := Vector2.ZERO
	for frame in capture.get_buffer(capture.get_frames_available()):
		level = level.max(frame.abs())
	return level

func _dispose(id: String) -> void:
	_audio_call("audio_stop", {"id": id})
	_audio_call("audio_dispose", {"id": id})

func _ended(id: String) -> void:
	var from := Time.get_ticks_msec()
	while not events.any(func(event): return event.type == "audio-ended" and event.id == id):
		if Time.get_ticks_msec() - from > 3000: return _finish("No end event for " + id)
		await get_tree().process_frame
	events.clear()

func _finish(message := "") -> void:
	if message: push_error(message)
	get_tree().quit(1 if message else 0)
