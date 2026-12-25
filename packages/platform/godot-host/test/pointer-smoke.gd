extends "res://addons/quaengine/host.gd"

# Sends input through a real Godot window and checks what the host reports for it.

var failed := false

func _expect(actual: Variant, expected: Variant, message: String) -> void:
	if JSON.stringify(actual, "", true) == JSON.stringify(expected, "", true): return
	failed = true
	push_error("%s: %s instead of %s" % [message, JSON.stringify(actual, "", true), JSON.stringify(expected, "", true)])

func _sent(event: InputEvent) -> Array:
	events.clear()
	_handle_input(event)
	return events.map(func(entry): return [entry.kind, entry.phase, entry.get("code", entry.get("x")), entry.get("metadata", {})])

func _mouse(index: MouseButton, pressed: bool, shift := false) -> InputEventMouseButton:
	var event := InputEventMouseButton.new()
	event.button_index = index
	event.pressed = pressed
	event.shift_pressed = shift
	event.position = Vector2(40, 10)
	return event

func _ready() -> void:
	running = true
	nodes["root"] = self
	var plain := {"shift": false, "ctrl": false, "alt": false, "meta": false}
	var held := plain.merged({"shift": true}, true)
	_expect(_sent(_mouse(MOUSE_BUTTON_LEFT, true)), [["pointer", "down", 40.0, plain.merged({"button": 0})]], "The left button")
	_expect(_sent(_mouse(MOUSE_BUTTON_RIGHT, true, true)), [["pointer", "down", 40.0, held.merged({"button": 2})]], "The right button with Shift")
	_expect(_sent(_mouse(MOUSE_BUTTON_MIDDLE, false)), [["pointer", "up", 40.0, plain.merged({"button": 1})]], "The middle button")
	_expect(_sent(_mouse(MOUSE_BUTTON_WHEEL_UP, true)), [["pointer", "wheel", 40.0, plain.merged({"deltaY": -72})]], "The wheel")
	_expect(_sent(_mouse(MOUSE_BUTTON_WHEEL_RIGHT, true)), [["pointer", "wheel", 40.0, plain.merged({"deltaX": 72})]], "The wheel sideways")
	_expect(_sent(_mouse(MOUSE_BUTTON_WHEEL_UP, false)), [], "The end of a wheel turn")
	var twin := _mouse(MOUSE_BUTTON_LEFT, true)
	twin.device = InputEvent.DEVICE_ID_EMULATION
	_expect(_sent(twin), [], "A mouse made from a finger")
	var finger := InputEventScreenTouch.new()
	finger.index = 1
	finger.pressed = true
	finger.position = Vector2(30, 10)
	_expect(_sent(finger), [["pointer", "down", 30.0, {"pointerType": "touch", "pointerId": 1}]], "A finger")
	finger.canceled = true
	_expect(_sent(finger), [["focus", "blur", null, {}]], "A canceled finger")
	var slide := InputEventScreenDrag.new()
	slide.position = Vector2(35, 10)
	_expect(_sent(slide), [["pointer", "move", 35.0, {"pointerType": "touch", "pointerId": 0}]], "A moving finger")
	var key := InputEventKey.new()
	key.keycode = KEY_MENU
	key.physical_keycode = KEY_MENU
	key.pressed = true
	_expect(_sent(key), [["keyboard", "down", "ContextMenu", plain]], "The menu key")
	for id in ["low", "high"]:
		_call("node_create", {"id": id, "kind": "node", "name": id, "parent": "root"})
		_call("node_transform", {"id": id, "transform": {"x": 0, "y": 0, "width": 100, "height": 100}})
	running = false
	await get_tree().process_frame
	_expect([_hit(self, Vector2(5, 5), {}), _hit(self, Vector2(5, 5), {"exclude": ["high"]}), _hit(self, Vector2(5, 5), {"exclude": ["high", "low"]})], ["high", "low", null], "Nodes left out of a hit test")
	print("Godot pointer: ", "failed" if failed else "passed")
	get_tree().quit(1 if failed else 0)
