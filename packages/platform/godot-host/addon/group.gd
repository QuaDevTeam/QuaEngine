extends RefCounted

# Draws a node together with its children into a texture and shows that in its
# place, blurred. Only the canvas items move: the scene tree, and so transforms
# and hit tests, stay as they are.

const GaussianBlur = preload("res://addons/quaengine/blur.gd")
const LIMIT := 4096.0
static var shader: Shader

var node: Control
var viewport: SubViewport
var passes = GaussianBlur.new()
var display := RID()
var material: ShaderMaterial
var shown: Texture2D
var drawn := Rect2()
var layout := []

func _init(target: Control) -> void:
	node = target
	if shader == null:
		shader = Shader.new()
		shader.code = "shader_type canvas_item; render_mode unshaded, blend_premul_alpha; varying vec4 fade; void vertex() { fade = vec4(COLOR.rgb * COLOR.a, COLOR.a); } void fragment() { COLOR = texture(TEXTURE, UV) * fade; }"
	material = ShaderMaterial.new()
	material.shader = shader
	viewport = SubViewport.new()
	viewport.disable_3d = true
	viewport.transparent_bg = true
	viewport.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	node.add_child(viewport, false, Node.INTERNAL_MODE_BACK)
	display = RenderingServer.canvas_item_create()
	RenderingServer.canvas_item_set_material(display, material.get_rid())
	attach()

# The viewport that shows this node: the closest group around it, or the window.
func _outer() -> RID:
	var parent := node.get_parent()
	while parent is Control:
		var group = parent.get("group")
		if group != null: return group.viewport.get_viewport_rid()
		parent = parent.get_parent()
	return node.get_viewport().get_viewport_rid()

func attach() -> void:
	var parent := node.get_parent()
	RenderingServer.canvas_item_set_parent(display, parent.get_canvas_item() if parent is CanvasItem else node.get_canvas())
	RenderingServer.canvas_item_set_parent(node.get_canvas_item(), viewport.find_world_2d().canvas)
	layout = []

func detach() -> void:
	RenderingServer.canvas_item_set_parent(display, RID())
	layout = []

func free_group() -> void:
	passes.clear()
	if display.is_valid(): RenderingServer.free_rid(display)
	display = RID()
	if is_instance_valid(viewport): viewport.queue_free()
	if is_instance_valid(node) and node.is_inside_tree():
		var parent := node.get_parent()
		RenderingServer.canvas_item_set_parent(node.get_canvas_item(), parent.get_canvas_item() if parent is CanvasItem else node.get_canvas())

# Everything the node and its children draw, in the node's own coordinates.
func _extent(item: Control, to_node: Transform2D) -> Rect2:
	var own := Rect2(Vector2.ZERO, item.size)
	if item.clip_contents: return to_node * own
	var shadow: Dictionary = item.box_style.get("boxShadow", {})
	if not shadow.is_empty():
		var reach := float(shadow.get("blurRadius", 0)) + maxf(0, float(shadow.get("spreadRadius", 0)))
		own = own.merge(Rect2(Vector2(float(shadow.get("offsetX", 0)), float(shadow.get("offsetY", 0))), item.size).grow(reach))
	var result := to_node * own
	for child in item.get_children():
		if child is Control and child.get_script() == node.get_script() and child.visible: result = result.merge(_extent(child, to_node * child.get_transform()))
	return result

func update(radius: float) -> void:
	if not node.is_inside_tree(): return
	var place := node.get_transform()
	# The clear edge keeps turned outlines smooth.
	var area := _extent(node, Transform2D.IDENTITY).grow(ceilf(radius * 3.0) + 1.0)
	var magnified := (node.get_screen_transform().get_scale()).abs().max(Vector2(0.01, 0.01))
	var fit := minf(1.0, LIMIT / maxf(1.0, maxf(area.size.x * magnified.x, area.size.y * magnified.y)))
	var pixels := Vector2i((area.size * magnified * fit).ceil()).max(Vector2i.ONE)
	var density := Vector2(pixels) / area.size.max(Vector2(0.01, 0.01))
	if absf(place.determinant()) < 0.0000001:
		RenderingServer.canvas_item_set_visible(display, false)
		return
	var outer := _outer()
	var next := [pixels, radius, area, outer]
	if next != layout:
		layout = next
		viewport.size = pixels
		RenderingServer.viewport_set_parent_viewport(viewport.get_viewport_rid(), outer)
		shown = passes.render(node, viewport.get_texture(), area.size, radius, true, outer) if radius > 0 else viewport.get_texture()
		drawn = Rect2()
	# Node coordinates start at the corner of the texture.
	viewport.canvas_transform = Transform2D(Vector2(density.x, 0), Vector2(0, density.y), -area.position * density) * place.affine_inverse()
	if drawn != area:
		drawn = area
		RenderingServer.canvas_item_clear(display)
		RenderingServer.canvas_item_add_texture_rect(display, area, shown.get_rid())
	RenderingServer.canvas_item_set_transform(display, place)
	RenderingServer.canvas_item_set_z_index(display, node.z_index)
	RenderingServer.canvas_item_set_draw_index(display, node.get_index())
	RenderingServer.canvas_item_set_visible(display, node.visible)
