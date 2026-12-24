extends "res://addons/quaengine/host.gd"

# Pieces of one line in different sizes and faces, placed by what the host measures:
# they share a baseline, follow each other without a gap and never wrap.

const HEIGHT := 90.0
const BASELINE := 100.0

func _ready() -> void:
	RenderingServer.set_default_clear_color(Color.BLACK)
	nodes["root"] = self
	var font_result := _create_resource({"id": "font", "kind": "font"}, FileAccess.get_file_as_bytes("res://font.otf"))
	if font_result.has("error"): return _fail(font_result.error)
	_call("font_register", {"resource": "font", "options": {"id": "font", "family": "Fixture", "weight": "400"}})
	var pieces := [
		{"text": "HH ", "style": {"fontSize": 24}},
		{"text": "HH", "style": {"fontSize": 60}},
		{"text": "HH", "style": {"fontSize": 40, "fontWeight": 700}},
		{"text": "HH", "style": {"fontSize": 40, "fontStyle": "italic"}},
		{"text": "HH", "style": {"fontSize": 40, "letterSpacing": 6}},
	]
	var x := 20.0
	for index in pieces.size():
		var piece: Dictionary = pieces[index]
		piece.style.merge({"fontFamily": "Fixture", "lineHeight": HEIGHT, "color": "#ffffff", "wrap": false, "verticalAlign": "center"})
		var size: Dictionary = _call("measure_text", {"text": piece.text, "style": piece.style}).value
		var id := "piece-%d" % index
		_call("node_create", {"id": id, "kind": "Span"})
		_call("node_transform", {"id": id, "transform": {"x": x, "y": BASELINE - size.baseline, "width": size.width, "height": HEIGHT}})
		_call("node_text", {"id": id, "text": piece.text, "style": piece.style})
		piece.x = x
		piece.width = size.width
		x += size.width
	var width := func(text: String, style: Dictionary) -> float:
		style.merge({"fontFamily": "Fixture", "fontSize": 24, "lineHeight": 30, "wrap": false})
		return _call("measure_text", {"text": text, "style": style}).value.width
	if width.call("HH ", {}) <= width.call("HH", {}): return _fail("A space at the end takes no width")
	if absf(width.call("HH", {"letterSpacing": 6}) - width.call("HH", {}) - 12) > 0.01: return _fail("Letter spacing is not measured")
	for frame in range(6): await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()
	var ratio := image.get_width() / get_viewport_rect().size.x
	var bottoms := []
	var ink := []
	for piece in pieces:
		var bottom := -1
		var count := 0
		for px in range(int(piece.x * ratio), int((piece.x + piece.width) * ratio)):
			for py in range(int(20 * ratio), int(180 * ratio)):
				if image.get_pixel(px, py).r > 0.5:
					bottom = maxi(bottom, py)
					count += 1
		bottoms.append((bottom + 1) / ratio)
		ink.append(count)
	print(JSON.stringify({"bottoms": bottoms, "ink": ink, "widths": pieces.map(func(piece): return piece.width)}))
	image.save_png("res://text.png")
	for bottom in bottoms:
		if absf(bottom - BASELINE) > 1.5: return _fail("A piece does not sit on the baseline: " + str(bottoms))
	if ink[2] <= ink[4] * 1.05: return _fail("Bold text is not heavier than regular text")
	get_tree().quit()

func _fail(message: String) -> void:
	push_error(message)
	get_tree().quit(1)
