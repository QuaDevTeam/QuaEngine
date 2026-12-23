extends "res://addons/quaengine/host.gd"

# Blurred and turned nodes draw through a texture. Checks in a real renderer that
# every frame of an animation equals the same state at rest, that a group follows
# its node through the tree, and that it leaves nothing behind.

var failed := false

func _expect(passed: bool, message: String) -> void:
	if passed: return
	failed = true
	push_error(message)

func _ready() -> void:
	nodes["root"] = self
	await _shot()
	var empty: Image = await _shot()
	var states := []
	for i in 16: states.append([maxf(0, i - 2) * 1.2, i * 4.0, 30.0 + i * 5])
	states.append([0.0, 0.0, 30.0])
	var moving := []
	_make(states[0])
	for state in states:
		_step(state)
		moving.append(await _shot())
	_remove_node(nodes["group"])
	for i in states.size():
		_make(states[i])
		for frame in 3: await _shot()
		_expect(_difference(moving[i], await _shot()) < 0.01, "Frame %d differs from its state at rest" % i)
		_remove_node(nodes["group"])
		await _shot()
	_make([4.0, 30.0, 60.0])
	for frame in 3: await _shot()
	var shown: Image = await _shot()
	_expect(_difference(shown, empty) > 0.5, "A blurred node is missing")
	# The turned box keeps its place for the pointer.
	_expect(_hit(self, Vector2(100, 65), {}) == "child", "The child is not hit where it is drawn")
	_expect(_hit(self, Vector2(62, 42), {}) == null, "The corner outside the turned box is hit")
	_call("node_visible", {"id": "group", "visible": false})
	await _shot()
	_expect(_difference(await _shot(), empty) == 0, "A hidden group is still drawn")
	_call("node_visible", {"id": "group", "visible": true})
	await _shot()
	_expect(_difference(await _shot(), shown) < 0.01, "A shown group differs")
	_call("node_parent", {"id": "group"})
	await _shot()
	_expect(_difference(await _shot(), empty) == 0, "A removed group is still drawn")
	_call("node_parent", {"id": "group", "parent": "root"})
	await _shot()
	_expect(_difference(await _shot(), shown) < 0.01, "A returned group differs")
	_remove_node(nodes["group"])
	await _shot()
	await _shot()
	_expect(get_child_count() == 0 and _difference(await _shot(), empty) == 0, "A group survived its node")
	print("Godot groups: ", "failed" if failed else "passed")
	get_tree().quit(1 if failed else 0)

func _make(state: Array) -> void:
	_call("node_create", {"id": "group", "kind": "node", "name": "group", "parent": "root"})
	_call("node_metadata", {"id": "group", "metadata": {}})
	_call("node_box", {"id": "group", "style": {"backgroundColor": "#3366cc"}})
	_call("node_create", {"id": "child", "kind": "node", "name": "child", "parent": "group"})
	_call("node_box", {"id": "child", "style": {"backgroundColor": "#cc3344"}})
	_step(state)

func _step(state: Array) -> void:
	_call("node_transform", {"id": "group", "transform": {"x": 80, "y": 40, "width": 80, "height": 50, "rotation": state[1], "blur": state[0]}})
	_call("node_transform", {"id": "child", "transform": {"x": 20, "y": 10, "width": state[2], "height": 20}})

func _shot() -> Image:
	await RenderingServer.frame_post_draw
	return get_viewport().get_texture().get_image()

func _difference(a: Image, b: Image) -> float:
	var worst := 0.0
	for y in a.get_height(): for x in a.get_width():
		var difference := a.get_pixel(x, y) - b.get_pixel(x, y)
		worst = maxf(worst, maxf(absf(difference.r), maxf(absf(difference.g), absf(difference.b))))
	return worst
