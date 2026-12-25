extends "res://addons/quaengine/host.gd"

# A track ends for the engine with its last sample, while its room rings on, also
# after the engine has disposed of it. A dry track only plays out its buffer.
# `pnpm --dir demo test:godot:audio` runs it. It needs no window.

const HALL := {"sizeMeters": 26.0, "decayMs": 1900.0, "damping": 0.35, "level": 0.6}

func _ready() -> void:
	nodes["root"] = self
	if not ClassDB.class_exists("QuaAudioTrack"):
		GDExtensionManager.load_extension("res://addons/quaengine/quaengine.gdextension")
	var tone := AudioStreamWAV.new()
	tone.format = AudioStreamWAV.FORMAT_16_BITS
	tone.mix_rate = 48000
	var bytes := PackedByteArray()
	bytes.resize(9600 * 2)
	for frame in 9600: bytes.encode_s16(frame * 2, int(sin(frame * 0.05) * 12000.0))
	tone.data = bytes
	resources["tone"] = tone

	_start("hall", HALL)
	await _ended("hall")
	if not _rings("hall"): return _finish("The hall is silent at the end of the source")
	_dispose("hall")
	if audio_tails.size() != 1: return _finish("A disposed track lost its room")
	var from := Time.get_ticks_msec()
	while not audio_tails.is_empty():
		if Time.get_ticks_msec() - from > 4000: return _finish("The tail never ends")
		await get_tree().process_frame
	var rang := Time.get_ticks_msec() - from
	if rang < 300: return _finish("The tail ended after %d ms" % rang)
	if get_child_count() != 0: return _finish("A finished tail kept its player")

	_start("dry", {})
	await _ended("dry")
	_dispose("dry")
	# Its last frames are still in the buffer of the generator.
	from = Time.get_ticks_msec()
	while not audio_tails.is_empty(): await get_tree().process_frame
	if Time.get_ticks_msec() - from > 500: return _finish("A dry track rings on")
	_start("cut", {})
	await get_tree().process_frame
	_dispose("cut")
	if not audio_tails.is_empty(): return _finish("A dry track left a tail")

	_start("again", HALL)
	for frame in 5: await get_tree().process_frame
	_audio_call("audio_stop", {"id": "again"})
	if not _rings("again"): return _finish("A stopped track lost its room")
	if _audio_call("audio_position", {"id": "again"}).value != 0.0: return _finish("A stopped track kept its position")
	_audio_call("audio_play", {"id": "again"})
	await _ended("again")
	_audio_call("audio_stop", {"id": "again"})
	_audio_call("audio_play", {"id": "again"})
	await _ended("again")
	_dispose("again")
	_drop_audio_tails()
	print("Godot audio room smoke passed; the hall rang for %d ms" % rang)
	_finish()

func _process(_delta: float) -> void:
	_pump_live_audio()

func _start(id: String, room: Dictionary) -> void:
	var spatial := {"enabled": true, "x": 0.5, "z": -1.0}
	if not room.is_empty(): spatial.room = room
	_audio_call("audio_create", {"id": id, "resource": "tone", "options": {"spatial": spatial}})
	_audio_call("audio_play", {"id": id})

func _rings(id: String) -> bool:
	return audio_live[id].track.tail_frames() > 0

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
