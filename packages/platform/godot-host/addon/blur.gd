extends RefCounted

const SHADER = preload("res://addons/quaengine/blur.gdshader")
var targets: Array[SubViewport] = []

func clear() -> void:
	for target in targets:
		if is_instance_valid(target): target.queue_free()
	targets.clear()

# A source that keeps changing, such as a group of nodes, is `live` and already
# premultiplied. Its passes stay in place while only their numbers change, and
# are drawn before `shown_in`, the viewport that shows the result.
func render(parent: Node, source: Texture2D, logical_size: Vector2, radius: float, live := false, shown_in := RID()) -> Texture2D:
	var steps := _steps(Vector2(source.get_size()), logical_size, radius, not live)
	if not live or targets.size() != steps.size():
		clear()
		var input := source
		for step in steps: input = _add_pass(parent, input, SubViewport.UPDATE_ALWAYS if live else SubViewport.UPDATE_ONCE)
	for index in steps.size():
		var target := targets[index]
		var quad: TextureRect = target.get_child(0)
		target.size = steps[index].extent
		quad.size = Vector2(steps[index].extent)
		for key in ["direction", "sigma", "premultiply"]: quad.material.set_shader_parameter(key, steps[index][key])
		if shown_in.is_valid(): RenderingServer.viewport_set_parent_viewport(target.get_viewport_rid(), shown_in)
	return targets[-1].get_texture()

# A wide blur starts from smaller copies, then blurs across and down.
func _steps(original: Vector2, logical_size: Vector2, radius: float, premultiply: bool) -> Array[Dictionary]:
	var steps: Array[Dictionary] = []
	var extent := Vector2i(original)
	var sigma := Vector2(radius, radius) * original / logical_size.max(Vector2.ONE)
	while maxf(sigma.x, sigma.y) > 8.0 and extent != Vector2i.ONE:
		var next := Vector2i(maxi(1, ceili(extent.x / 2.0)), maxi(1, ceili(extent.y / 2.0)))
		steps.append({"extent": next, "direction": Vector2.ZERO, "sigma": 0.0, "premultiply": premultiply and steps.is_empty()})
		sigma *= Vector2(next) / Vector2(extent)
		extent = next
	steps.append({"extent": extent, "direction": Vector2.RIGHT, "sigma": sigma.x, "premultiply": premultiply and steps.is_empty()})
	steps.append({"extent": extent, "direction": Vector2.DOWN, "sigma": sigma.y, "premultiply": false})
	return steps

func _add_pass(parent: Node, source: Texture2D, update_mode: SubViewport.UpdateMode) -> Texture2D:
	var target := SubViewport.new()
	target.disable_3d = true
	target.transparent_bg = true
	target.render_target_update_mode = update_mode
	parent.add_child(target)
	targets.append(target)
	var quad := TextureRect.new()
	quad.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	quad.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	quad.texture = source
	quad.material = ShaderMaterial.new()
	quad.material.shader = SHADER
	target.add_child(quad)
	return target.get_texture()
