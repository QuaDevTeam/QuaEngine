extends Control

# Turned boxes, borders, gradients and images, for comparison with the same CSS in Chromium.

const ProjectionNode = preload("res://addons/quaengine/scene_node.gd")
var projection_shader = preload("res://addons/quaengine/projection.gdshader")
var resources: Dictionary = {}

func parse_color(value: String) -> Color: return Color(value)
func warn_once(_key: String, message: String) -> void: push_error(message)

func _node(parent: Node, x: float, y: float, width: float, height: float, rotation: float, style := {}) -> Control:
	var node = ProjectionNode.new()
	node.host = self
	parent.add_child(node)
	node.apply_transform({"x": x, "y": y, "width": width, "height": height, "rotation": rotation})
	node.box_style = style
	return node

func _ready() -> void:
	RenderingServer.set_default_clear_color(Color.BLACK)
	var white := Image.create(4, 4, false, Image.FORMAT_RGBA8)
	white.fill(Color.WHITE)
	var parent := _node(self, 60, 20, 160, 100, 10, {"backgroundColor": "#3366cc", "borderColor": "#ffffff", "borderWidth": 6})
	_node(parent, 40, 30, 60, 30, 0, {"backgroundColor": "#ffcc00"})
	_node(self, 280, 90, 140, 70, -20, {"backgroundGradient": {"kind": "linear", "angleDegrees": 90, "stops": [{"position": 0, "color": "#ff3300"}, {"position": 1, "color": "#ffffff"}]}})
	_node(self, 500, 40, 100, 80, 33).apply_sprite(ImageTexture.create_from_image(white), {})
	_node(self, 60, 220, 120, 60, 0, {"backgroundColor": "#22aa66"})
	_node(self, 220, 220, 100, 60, 0).apply_sprite(ImageTexture.create_from_image(white), {})
	# Turning back upright must leave no soft edges.
	var back := _node(self, 400, 220, 100, 60, 12, {"backgroundColor": "#cc3344"})
	var inner := _node(back, 10, 10, 30, 20, 0, {"backgroundColor": "#ffffff"})
	await RenderingServer.frame_post_draw
	back.apply_transform({"rotation": 0})
	if back.turned or inner.turned: push_error("An upright node is still drawn as turned")
	for frame in range(4): await RenderingServer.frame_post_draw
	get_viewport().get_texture().get_image().save_png("res://godot-edges.png")
	get_tree().quit()
