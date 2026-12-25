extends Control

signal module_ready
signal module_closed
signal module_failed(message: String)
signal story_message(message: Dictionary)
signal story_result(outcome: Dictionary)
@export var auto_start := true
@export var standalone := true
@export var content_root := "res://"
@export var storage_namespace := ""
var stopping := false
var owned_audio_buses: Array[String] = []

const ProjectionNode = preload("res://addons/quaengine/scene_node.gd")
var projection_shader: Shader = preload("res://addons/quaengine/projection.gdshader")
var vm: RefCounted
var nodes: Dictionary = {}
var resources: Dictionary = {}
var fonts: Dictionary = {}
var media_files: Dictionary = {}
var font_variations: Dictionary = {}
var audio: Dictionary = {}
var audio_live: Dictionary = {}
# Disposed tracks whose echoes and room still ring.
var audio_tails: Array = []
var audio_listener: Dictionary = {"positionX": 0.0, "positionY": 0.0, "positionZ": 0.0, "forwardX": 0.0, "forwardY": 0.0, "forwardZ": -1.0, "upX": 0.0, "upY": 1.0, "upZ": 0.0}
var registered_embeds: Dictionary = {}
var mounted_embeds: Dictionary = {}
var events: Array = []
var warnings: Dictionary = {}
var stage: Control
var running := false
var frame_number := 0
var review_dir := ""
var review_busy := false
var embedded_request: Dictionary = {}
var pending_story_messages: Array[Dictionary] = []
var emitted_story_result := false
var frame_times: Array[float] = []
var script_times: Array[float] = []

func _ready() -> void:
	focus_mode = Control.FOCUS_ALL
	resized.connect(func(): events.append({"type": "layout"}))
	if standalone: grab_focus()
	if auto_start: start_module()

func start_module() -> void:
	if running or stopping: return
	if not content_root.begins_with("res://") or not _safe_path(content_root):
		_fail("Invalid module content_root")
		return
	if not standalone and storage_namespace.is_empty():
		_fail("Embedded Godot modules require a storage_namespace")
		return
	if not storage_namespace.is_empty() and (storage_namespace.contains(":") or storage_namespace.contains("\\") or Array(storage_namespace.split("/")).any(func(part): return part.is_empty() or part == "." or part == "..")):
		_fail("Invalid module storage_namespace")
		return
	nodes["root"] = self
	if not ClassDB.class_exists("QuaJsRuntime"):
		GDExtensionManager.load_extension("res://addons/quaengine/quaengine.gdextension")
	vm = ClassDB.instantiate("QuaJsRuntime")
	if vm == null:
		push_error("QuaEngine Godot GDExtension could not load.")
		_fail("QuaEngine Godot startup/runtime failed")
		return
	var manifest = JSON.parse_string(FileAccess.get_file_as_string(_mapped_path("res://target-bundle-manifest.json")))
	if not manifest is Dictionary or manifest.get("target") != "godot" or manifest.get("targetCoreResolver") != "godot-core-resolver":
		push_error("Invalid Godot target-bundle manifest.")
		_fail("QuaEngine Godot startup/runtime failed")
		return
	if manifest.get("profile") == "debug":
		for argument in OS.get_cmdline_user_args():
			if argument.begins_with("--qua-review-dir="):
				review_dir = argument.trim_prefix("--qua-review-dir=")
				DirAccess.make_dir_recursive_absolute(review_dir.path_join("requests"))
				DirAccess.make_dir_recursive_absolute(review_dir.path_join("responses"))
	# The file matches the JavaScript engine that Quack built into the GDExtension.
	var program := _mapped_path("res://qua/runtime.hbc")
	if not FileAccess.file_exists(program): program = _mapped_path("res://qua/runtime.js")
	var source := FileAccess.get_file_as_bytes(program)
	if source.is_empty():
		push_error("Missing QuaEngine Godot runtime bundle.")
		_fail("QuaEngine Godot startup/runtime failed")
		return
	running = vm.start(source, Callable(self, "bridge"))
	if not running:
		_fail("QuaEngine Godot startup/runtime failed")

func open_story(session_id: String, parameters: Dictionary = {}) -> void:
	if running or stopping:
		push_error("Close the previous story before opening another")
		return
	if not _valid_story_json(parameters) or JSON.stringify(parameters).to_utf8_buffer().size() > 65536:
		module_failed.emit("Embedded parameters must be bounded finite JSON")
		return
	standalone = false
	emitted_story_result = false
	embedded_request = {"protocol": "qua-embedded", "version": 1, "type": "open", "sessionId": session_id, "storageNamespace": storage_namespace, "parameters": parameters.duplicate(true)}
	start_module()

func _valid_story_json(value: Variant, depth := 0) -> bool:
	if depth > 24: return false
	match typeof(value):
		TYPE_NIL, TYPE_BOOL, TYPE_INT, TYPE_STRING: return true
		TYPE_FLOAT: return is_finite(value)
		TYPE_ARRAY:
			if value.size() > 16384: return false
			for item in value:
				if not _valid_story_json(item, depth + 1): return false
			return true
		TYPE_DICTIONARY:
			if value.size() > 16384: return false
			for key in value:
				if typeof(key) != TYPE_STRING or key in ["__proto__", "prototype", "constructor"] or not _valid_story_json(value[key], depth + 1): return false
			return true
	return false

func cancel_story() -> void:
	if embedded_request.is_empty(): return
	events.append({"type": "embedded-command", "command": {"protocol": "qua-embedded", "version": 1, "type": "cancel", "sessionId": embedded_request.sessionId}})

func _flush_story_messages(include_closed := false) -> void:
	var pending := pending_story_messages
	pending_story_messages = []
	for message in pending:
		if message.get("sessionId") != embedded_request.get("sessionId"): continue
		if message.get("type") == "closed" and not include_closed:
			pending_story_messages.append(message)
			continue
		if message.get("type") == "result":
			if emitted_story_result: continue
			emitted_story_result = true
			story_result.emit(message.get("outcome", {}))
		story_message.emit(message)

func _process(_delta: float) -> void:
	if not running:
		return
	_pump_live_audio()
	frame_number += 1
	if not review_dir.is_empty():
		frame_times.append(_delta * 1000.0)
		if frame_times.size() > 600: frame_times.pop_front()
	var pending := events
	events = []
	var tick_start := Time.get_ticks_usec()
	running = vm.tick(Time.get_ticks_usec() / 1000.0, JSON.stringify(pending))
	_flush_story_messages()
	if not review_dir.is_empty():
		script_times.append(float(Time.get_ticks_usec() - tick_start) / 1000.0)
		if script_times.size() > 600: script_times.pop_front()
	if not running:
		push_error(vm.last_error())
		_fail("QuaEngine Godot startup/runtime failed")
	if not review_dir.is_empty() and not review_busy:
		_review_request()

func _fail(message: String) -> void:
	push_error(message)
	module_failed.emit(message)
	if standalone: get_tree().quit(1)
	else: stop_module()

func stop_module() -> void:
	if stopping: return
	stopping = true
	running = false
	call_deferred("_finish_stop")

func _finish_stop() -> void:
	var shutdown_error := ""
	if vm:
		vm.request_shutdown()
		for iteration in range(32):
			if vm.is_closed(): break
			if not vm.tick(Time.get_ticks_usec() / 1000.0, "[]"): break
		if not vm.is_closed(): shutdown_error = "Embedded shutdown did not settle; native resources were released"
	_cleanup()
	if not shutdown_error.is_empty() and not embedded_request.is_empty():
		var envelope := {"protocol": "qua-embedded", "version": 1, "sessionId": embedded_request.sessionId}
		if not emitted_story_result and not pending_story_messages.any(func(message): return message.get("type") == "result"):
			var result := envelope.duplicate()
			result.merge({"type": "result", "outcome": {"status": "error", "code": "SHUTDOWN_TIMEOUT", "message": shutdown_error}})
			pending_story_messages.append(result)
		var error := envelope.duplicate()
		error.merge({"type": "error", "error": {"code": "SHUTDOWN_TIMEOUT", "message": shutdown_error}})
		pending_story_messages.append(error)
		if not pending_story_messages.any(func(message): return message.get("type") == "closed"):
			var closed := envelope.duplicate()
			closed["type"] = "closed"
			pending_story_messages.append(closed)
	for child in get_children():
		if child.get_script() == ProjectionNode:
			child.hide()
			remove_child(child)
			child.queue_free()
	nodes.clear()
	events.clear()
	stopping = false
	_flush_story_messages(true)
	if not shutdown_error.is_empty(): module_failed.emit(shutdown_error)
	module_closed.emit()

func register_embed(key: String, target: Variant) -> void:
	if key.is_empty(): return
	registered_embeds[key] = target
	_remount_embeds_for_key(key)

func unregister_embed(key: String) -> void:
	registered_embeds.erase(key)
	_remount_embeds_for_key(key)

func _remount_embeds_for_key(key: String) -> void:
	if key.is_empty(): return
	for mount_id in mounted_embeds.keys().duplicate():
		var entry: Variant = mounted_embeds.get(mount_id)
		if not (entry is Dictionary): continue
		var src: String = str(entry.get("src", ""))
		var target_node_id: String = str(entry.get("target_node_id", ""))
		var embed_type: String = str(entry.get("type", ""))
		if src == key or target_node_id == key or embed_type == key:
			var method: String = str(entry.get("method", "embed_mount"))
			var mount_args: Dictionary = entry.get("args", {}).duplicate(true)
			_mount_embed_entry(str(mount_id), method, mount_args)

func emit_live2d_motion_ended(mount_id: String, playback_id: String, group_name: String, index := 0, motion_name := "") -> void:
	var payload := {"type": "live2d-motion-ended", "id": mount_id, "playbackId": playback_id, "group": group_name, "index": index}
	if not motion_name.is_empty(): payload["name"] = motion_name
	events.append(payload)

func emit_spine_animation_ended(mount_id: String, playback_id: String, track_index: int, animation_name: String) -> void:
	events.append({"type": "spine-animation-ended", "id": mount_id, "playbackId": playback_id, "trackIndex": track_index, "animation": animation_name})

func emit_embed_event(mount_id: String, event_name: String, payload: Dictionary = {}) -> void:
	events.append({"type": "embed-event", "id": mount_id, "event": event_name, "payload": payload})

func _exit_tree() -> void:
	_cleanup()

func _cleanup() -> void:
	running = false
	if vm:
		vm.stop()
	for mount_id in mounted_embeds.keys().duplicate():
		_dispose_embed_mount(mount_id)
	mounted_embeds.clear()
	for player in audio.values():
		if is_instance_valid(player):
			player.stop()
			if player.get_parent(): player.get_parent().remove_child(player)
			player.queue_free()
	audio.clear()
	audio_live.clear()
	_drop_audio_tails()
	for bus in owned_audio_buses:
		var index := AudioServer.get_bus_index(bus)
		if index >= 0: AudioServer.remove_bus(index)
	owned_audio_buses.clear()
	for res in resources.values():
		if res != null and res is Object and res.has_method("close"):
			res.close()
	resources.clear()
	for path in media_files.values(): DirAccess.remove_absolute(path)
	media_files.clear()
	fonts.clear()
	font_variations.clear()

func _input(event: InputEvent) -> void:
	if standalone: _handle_input(event)
	elif event is InputEventMouseButton and event.pressed and not get_global_rect().has_point(event.position) and has_focus():
		release_focus()
		events.append({"kind": "focus", "phase": "blur"})

func _gui_input(event: InputEvent) -> void:
	if not standalone:
		if event is InputEventMouseButton and event.pressed: grab_focus()
		_handle_input(event)

func _handle_input(event: InputEvent) -> void:
	if not running: return
	# Godot can also report a finger as a mouse, or a mouse as a finger. The original says more.
	if event.device == InputEvent.DEVICE_ID_EMULATION: return
	if event is InputEventMouseButton:
		var point: Vector2 = get_global_transform().affine_inverse() * event.position if standalone else event.position
		var metadata := _modifiers(event)
		if WHEEL_TURNS.has(event.button_index):
			if event.pressed:
				metadata.merge(WHEEL_TURNS[event.button_index])
				events.append({"kind": "pointer", "phase": "wheel", "x": point.x, "y": point.y, "metadata": metadata})
		elif MOUSE_BUTTONS.has(event.button_index):
			metadata.button = MOUSE_BUTTONS[event.button_index]
			events.append({"kind": "pointer", "phase": "down" if event.pressed else "up", "x": point.x, "y": point.y, "metadata": metadata})
	elif event is InputEventMouseMotion:
		var point: Vector2 = get_global_transform().affine_inverse() * event.position if standalone else event.position
		events.append({"kind": "pointer", "phase": "move", "x": point.x, "y": point.y})
	elif event is InputEventKey:
		var code := OS.get_keycode_string(event.physical_keycode)
		var key := OS.get_keycode_string(event.keycode)
		var codes := {"Space": "Space", "Enter": "Enter", "Escape": "Escape", "PageDown": "PageDown", "PageUp": "PageUp", "Left": "ArrowLeft", "Right": "ArrowRight", "Up": "ArrowUp", "Down": "ArrowDown", "Shift": "ShiftLeft", "Ctrl": "ControlLeft", "Menu": "ContextMenu"}
		code = codes.get(code, "Key" + code.to_upper() if code.length() == 1 else code)
		events.append({"kind": "keyboard", "phase": "down" if event.pressed else "up", "key": " " if key == "Space" else key, "code": code, "repeat": event.echo, "metadata": _modifiers(event)})
	elif event is InputEventScreenTouch and event.canceled:
		events.append({"kind": "focus", "phase": "blur"})
	elif event is InputEventScreenTouch or event is InputEventScreenDrag:
		var point: Vector2 = get_global_transform().affine_inverse() * event.position if standalone else event.position
		var phase := "move" if event is InputEventScreenDrag else "down" if event.pressed else "up"
		events.append({"kind": "pointer", "phase": phase, "x": point.x, "y": point.y, "metadata": {"pointerType": "touch", "pointerId": event.index}})

# Buttons as in the DOM, and the wheel in pixels.
const MOUSE_BUTTONS := {MOUSE_BUTTON_LEFT: 0, MOUSE_BUTTON_MIDDLE: 1, MOUSE_BUTTON_RIGHT: 2}
const WHEEL_TURNS := {MOUSE_BUTTON_WHEEL_UP: {"deltaY": -72}, MOUSE_BUTTON_WHEEL_DOWN: {"deltaY": 72}, MOUSE_BUTTON_WHEEL_LEFT: {"deltaX": -72}, MOUSE_BUTTON_WHEEL_RIGHT: {"deltaX": 72}}

func _modifiers(event: InputEventWithModifiers) -> Dictionary:
	return {"shift": event.shift_pressed, "ctrl": event.ctrl_pressed, "alt": event.alt_pressed, "meta": event.meta_pressed}

func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT:
		events.append({"kind": "focus", "phase": "blur"})
	elif what == NOTIFICATION_APPLICATION_FOCUS_IN:
		events.append({"kind": "focus", "phase": "focus"})

func bridge(method: String, raw: String, bytes: PackedByteArray = PackedByteArray()) -> Variant:
	if method == "read_bytes":
		if not _safe_path(raw):
			push_error("Rejected resource path: " + raw)
			return null
		var file := FileAccess.open(_mapped_path(raw), FileAccess.READ)
		return file.get_buffer(file.get_length()) if file else null
	if method == "write_bytes":
		if not raw.begins_with("user://qua/") or not _safe_path(raw):
			return false
		var destination := _mapped_path(raw)
		DirAccess.make_dir_recursive_absolute(destination.get_base_dir())
		var temporary := destination + ".tmp"
		var file := FileAccess.open(temporary, FileAccess.WRITE)
		if not file:
			return false
		file.store_buffer(bytes)
		file.flush()
		var ok := file.get_error() == OK
		file.close()
		return ok and DirAccess.rename_absolute(temporary, destination) == OK
	var args = JSON.parse_string(raw)
	if not args is Dictionary:
		return JSON.stringify({"error": "Invalid host arguments"})
	if method == "resource_create":
		return JSON.stringify(_create_resource(args, bytes))
	return JSON.stringify(_call(method, args))

func _storage_prefix() -> String:
	return "user://qua/" + (storage_namespace.trim_suffix("/") + "/" if not storage_namespace.is_empty() else "")

func _mapped_path(path: String) -> String:
	if path.begins_with("res://"): return content_root.trim_suffix("/") + "/" + path.trim_prefix("res://")
	return _storage_prefix() + path.trim_prefix("user://qua/")

func _safe_path(path: String) -> bool:
	if not path.begins_with("res://") and not path.begins_with("user://qua/"):
		return false
	var relative := path.trim_prefix("res://").trim_prefix("user://qua/")
	return not relative.contains("\\") and not relative.contains(":") and not relative.split("/").has("..") and not relative.split("/").has(".")

func _call(method: String, args: Dictionary) -> Dictionary:
	var id: String = args.get("id", "")
	var node = nodes.get(id)
	match method:
		"embedded_open": return {"value": embedded_request}
		"embedded_event":
			pending_story_messages.append(args)
		"frame_rate":
			if standalone: Engine.max_fps = clampi(int(args.get("value", 0)), 0, 240)
		"ready": module_ready.emit()
		"clock": return {"value": Time.get_ticks_usec() / 1000.0}
		"log":
			var message: String = args.get("text", "")
			if args.get("level") == "error": push_error(message)
			elif args.get("level") == "warn": push_warning(message)
			else: print(message)
		"container_size": return {"value": {"width": size.x, "height": size.y}}
		"node_create":
			var item = ProjectionNode.new()
			item.host = self
			item.projection_id = id
			item.projection_kind = args.get("kind", "")
			item.name = args.get("name", id)
			nodes[id] = item
			nodes.get(args.get("parent", "root"), self).add_child(item)
			if item.projection_kind == "stage": stage = item
		"node_destroy":
			if is_instance_valid(node) and node != self: _remove_node(node)
		"node_clear":
			if is_instance_valid(node):
				for child in node.get_children():
					if child.get_script() == ProjectionNode: _remove_node(child)
		"node_parent":
			if is_instance_valid(node):
				if args.has("parent"):
					var target_parent = nodes.get(args.parent)
					if is_instance_valid(target_parent):
						if node.get_parent() == null: target_parent.add_child(node)
						elif node.get_parent() != target_parent: node.reparent(target_parent)
				elif node.get_parent(): node.get_parent().remove_child(node)
		"node_visible":
			if is_instance_valid(node): node.visible = args.get("visible", true)
		"node_transform":
			if is_instance_valid(node): node.apply_transform(args.get("transform", {}))
		"node_text":
			if is_instance_valid(node): node.apply_text(args.get("text", ""), args.get("style", {}), args.get("rich", false))
		"node_sprite":
			if is_instance_valid(node): node.apply_sprite(resources.get(args.get("resource", "")), args.get("options", {}))
		"node_metadata":
			if is_instance_valid(node): node.projection_metadata = args.get("metadata", {})
		"node_box":
			if is_instance_valid(node):
				node.box_style = args.get("style", {})
				node.queue_redraw()
		"node_control":
			if is_instance_valid(node): node.set_meta("control", args.get("control", {}))
		"hit_test":
			var point := Vector2(float(args.point.x), float(args.point.y))
			if is_instance_valid(stage): point = stage.get_global_transform() * point
			return {"value": _hit(node, point, args.get("options", {}))}
		"measure_text":
			var style: Dictionary = args.get("style", {})
			var font := resolve_font(style)
			var font_size := int(style.get("fontSize", 24))
			if not style.get("wrap", true):
				var line := font.get_string_size(args.get("text", ""), HORIZONTAL_ALIGNMENT_LEFT, -1, font_size)
				# CSS spaces after every letter, Godot only between them.
				var spacing := int(style.get("letterSpacing", 0)) if line.x > 0 else 0
				return {"value": {"width": line.x + spacing, "height": font.get_height(font_size), "baseline": font.get_ascent(font_size)}}
			var measured := font.get_multiline_string_size(args.get("text", ""), HORIZONTAL_ALIGNMENT_LEFT, float(args.get("maxWidth", -1)), font_size)
			# Font sizes are fractional but measured extents are pixel-rounded.
			# Ceil would turn a single 43.75-unit line measured as 44 into two.
			var lines := maxf(1, roundf(measured.y / font.get_height(font_size)))
			return {"value": {"width": measured.x, "height": lines * float(style.get("lineHeight", font.get_height(font_size)))}}
		"resource_release":
			var released = resources.get(id)
			if released != null and released is Object and released.has_method("close"):
				released.close()
			resources.erase(id)
			if media_files.has(id):
				DirAccess.remove_absolute(media_files[id])
				media_files.erase(id)
		"font_register":
			fonts[args.options.id] = {"font": resources.get(args.resource), "options": args.options}
			font_variations.clear()
			_refresh_fonts()
		"font_unregister":
			fonts.erase(id)
			font_variations.clear()
			_refresh_fonts()
		"file_exists": return {"value": _safe_path(args.path) and FileAccess.file_exists(_mapped_path(args.path))}
		"capture_node": _capture_node(args)
		"file_mkdir", "file_delete", "file_move", "file_list": return _file_call(method, args)
		"audio_create", "audio_play", "audio_pause", "audio_stop", "audio_volume", "audio_loop", "audio_rate", "audio_seek", "audio_position", "audio_dispose", "audio_bus_volume", "audio_spatial", "audio_effects", "audio_listener": return _audio_call(method, args)
		"live2d_mount", "live2d_update", "live2d_motion", "live2d_dispose", "spine_mount", "spine_update", "spine_dispose", "embed_mount", "embed_update", "embed_dispose": return _embed_call(method, args)
		"startup_error":
			push_error(args.get("message", "QuaEngine startup failed"))
			_fail("QuaEngine Godot startup/runtime failed")
		"quit":
			if standalone: get_tree().quit()
			else: stop_module()
		"destroy":
			for mount_id in mounted_embeds.keys().duplicate(): _dispose_embed_mount(mount_id)
			mounted_embeds.clear()
			for player in audio.values(): player.queue_free()
			audio.clear()
			audio_live.clear()
			_drop_audio_tails()
			for child in get_children():
				if child.get_script() == ProjectionNode: child.queue_free()
			nodes.clear()
			for res in resources.values():
				if res is Object and res.has_method("close"):
					res.close()
			resources.clear()
			fonts.clear()
			font_variations.clear()
		_:
			return {"error": "Unsupported Godot host operation: " + method}
	return {"value": null}

func _remove_node(node: Control) -> void:
	for child in node.get_children():
		if child.get_script() == ProjectionNode: _remove_node(child)
	for mount_id in mounted_embeds.keys().duplicate():
		var entry: Dictionary = mounted_embeds.get(mount_id, {})
		if entry.get("node_id") == node.projection_id:
			_dispose_embed_mount(mount_id)
	nodes.erase(node.projection_id)
	node.hide()
	if node.get_parent(): node.get_parent().remove_child(node)
	node.queue_free()

func _hit(node: Node, point: Vector2, options: Dictionary) -> Variant:
	if not is_instance_valid(node) or (node is CanvasItem and not node.is_visible_in_tree()): return null
	if node.get_script() == ProjectionNode and node.projection_id in options.get("exclude", []): return null
	if node is Control and node.clip_contents:
		if not Rect2(Vector2.ZERO, node.size).has_point(node.get_global_transform().affine_inverse() * point): return null
	var children := node.get_children()
	children.reverse()
	children.sort_custom(func(a, b): return a.z_index > b.z_index if a is CanvasItem and b is CanvasItem else false)
	for child in children:
		if child.get_script() == ProjectionNode:
			var found = _hit(child, point, options)
			if found != null: return found
	if node.get_script() != ProjectionNode: return null
	var metadata: Dictionary = node.projection_metadata
	if options.has("metadataKey") and not metadata.has(options.metadataKey): return null
	if options.has("metadataKeys") and not options.metadataKeys.any(func(key): return metadata.has(key)): return null
	if absf(node.get_global_transform().determinant()) < 0.00001: return null
	if Rect2(Vector2.ZERO, node.size).has_point(node.get_global_transform().affine_inverse() * point): return node.projection_id
	return null

func _create_resource(args: Dictionary, bytes: PackedByteArray) -> Dictionary:
	var kind: String = args.get("kind", "")
	if kind == "sha256":
		var hash := HashingContext.new()
		hash.start(HashingContext.HASH_SHA256)
		hash.update(bytes)
		return {"value": hash.finish().hex_encode()}
	var id: String = args.get("id", "")
	var resource: Variant = null
	var description := {"id": id, "kind": kind, "source": args.get("source"), "mimeType": args.get("mimeType")}
	match kind:
		"custom":
			resource = bytes.duplicate()
			description.metadata = {"customBytes": true}
		"texture", "spriteFrame", "renderTexture":
			var image := Image.new()
			var result := ERR_FILE_UNRECOGNIZED
			if bytes.size() >= 8 and bytes[0] == 137 and bytes[1] == 80:
				result = image.load_png_from_buffer(bytes)
			elif bytes.size() >= 12 and bytes.slice(8, 12).get_string_from_ascii() == "WEBP":
				result = image.load_webp_from_buffer(bytes)
			elif bytes.size() >= 2 and bytes[0] == 255 and bytes[1] == 216:
				result = image.load_jpg_from_buffer(bytes)
			if result != OK: return {"error": "Unsupported Godot image: " + str(args.get("source", id))}
			resource = ImageTexture.create_from_image(image)
			description.width = image.get_width()
			description.height = image.get_height()
			if kind == "renderTexture": description.metadata = {"renderTexture": true}
		"font":
			var font := FontFile.new()
			font.data = bytes
			# Hinted raster glyphs preserve small CJK strokes. MSDF loses detail in
			# compact UI; oversampling keeps raster text clean under stage scaling.
			font.multichannel_signed_distance_field = false
			font.oversampling = 2.0
			font.hinting = TextServer.HINTING_LIGHT
			font.subpixel_positioning = TextServer.SUBPIXEL_POSITIONING_AUTO
			resource = font
		"video":
			if bytes.size() >= 4 and bytes[0] == 0x51 and bytes[1] == 0x4C and bytes[2] == 0x58 and ClassDB.class_exists("QuaLixVideoClip"):
				var clip = ClassDB.instantiate("QuaLixVideoClip")
				if clip == null or not clip.open(bytes):
					return {"error": "Godot could not decode QuaLix video: " + (clip.last_error() if clip != null else id)}
				resource = clip
				description.width = clip.width()
				description.height = clip.height()
				description.duration = clip.duration_ms()
			elif bytes.slice(0, 4).get_string_from_ascii() != "OggS":
				return {"error": "Godot video requires QuaLix (.qlx) or Theora in Ogg; configure video.format: qlx or ogv for this asset target."}
			else:
				DirAccess.make_dir_recursive_absolute("user://qua-media/" + str(get_instance_id()))
				var path := "user://qua-media/" + str(get_instance_id()) + "/" + id.sha256_text() + ".ogv"
				var file := FileAccess.open(path, FileAccess.WRITE)
				if not file: return {"error": "Cannot prepare Godot video decoder file"}
				file.store_buffer(bytes)
				file.close()
				var video := VideoStreamTheora.new()
				video.file = path
				resource = video
				media_files[id] = path
		"audio":
			if bytes.slice(0, 4).get_string_from_ascii() == "OggS":
				resource = AudioStreamOggVorbis.load_from_buffer(bytes)
			elif bytes.slice(0, 4).get_string_from_ascii() == "RIFF":
				resource = AudioStreamWAV.load_from_buffer(bytes)
			else:
				var stream := AudioStreamMP3.new()
				stream.data = bytes
				resource = stream
			if resource: description.duration = resource.get_length() * 1000.0
		_: return {"error": "Unsupported Godot resource kind: " + kind}
	if resource == null: return {"error": "Godot could not decode resource: " + id}
	resources[id] = resource
	return {"value": description}

func _resolve_embed_resource(resource_id: String) -> Variant:
	return resources.get(resource_id)

func _lookup_registered_embed(args: Dictionary, embed_type: String) -> Variant:
	var src: String = str(args.get("src", ""))
	if not src.is_empty() and registered_embeds.has(src):
		return registered_embeds[src]
	var target_node_id: String = str(args.get("nodeId", ""))
	if not target_node_id.is_empty() and registered_embeds.has(target_node_id):
		return registered_embeds[target_node_id]
	if not embed_type.is_empty() and registered_embeds.has(embed_type):
		return registered_embeds[embed_type]
	return null

func _embed_call(method: String, args: Dictionary) -> Dictionary:
	var id: String = str(args.get("id", ""))
	if id.is_empty(): return {"error": "Missing embed mount id"}
	match method:
		"live2d_dispose", "spine_dispose", "embed_dispose":
			_dispose_embed_mount(id)
		"live2d_update", "spine_update", "embed_update":
			var entry: Variant = mounted_embeds.get(id)
			if entry is Dictionary:
				var recorded_args: Variant = entry.get("args")
				if recorded_args is Dictionary:
					for k in args.keys():
						recorded_args[k] = args[k]
					if args.has("src"): entry["src"] = str(args["src"])
					if args.has("type"): entry["type"] = str(args["type"])
				var instance: Variant = entry.get("instance")
				if is_instance_valid(instance):
					if instance is Control and args.has("width") and args.has("height"):
						instance.size = Vector2(float(args.width), float(args.height))
					if instance.has_method("update_projection"): instance.call("update_projection", args)
					elif instance.has_method("update"): instance.call("update", args)
		"live2d_motion":
			var entry: Variant = mounted_embeds.get(id)
			if entry is Dictionary:
				var instance: Variant = entry.get("instance")
				if is_instance_valid(instance) and instance.has_method("play_motion"):
					instance.call("play_motion", args.get("motion", {}))
		"live2d_mount", "spine_mount", "embed_mount":
			return _mount_embed_entry(id, method, args)
	return {"value": null}

func _mount_embed_entry(id: String, method: String, args: Dictionary) -> Dictionary:
	_dispose_embed_mount(id)
	var embed_type: String = "live2d" if method == "live2d_mount" else ("spine" if method == "spine_mount" else str(args.get("type", "")))
	var node_id: String = str(args.get("node", ""))
	var parent_node: Variant = nodes.get(node_id)
	if not is_instance_valid(parent_node):
		return {"error": "Missing parent projection node for embed mount: " + node_id}
	var instance: Variant = null
	var owned := true
	var target: Variant = _lookup_registered_embed(args, embed_type)
	if target is Callable:
		instance = target.call(parent_node, args, Callable(self, "_resolve_embed_resource"))
	elif target is Node:
		instance = target
		owned = false
	elif embed_type == "live2d" and ClassDB.class_exists("GDCubismUserModel"):
		instance = ClassDB.instantiate("GDCubismUserModel")
		if instance != null:
			var res_path := str(args.get("modelPath", args.get("src", "")))
			if not res_path.is_empty():
				instance.set("assets", _mapped_path(res_path if res_path.begins_with("res://") else "res://" + res_path))
			if instance.has_method("setup_projection"): instance.call("setup_projection", args, Callable(self, "_resolve_embed_resource"))
	elif embed_type == "spine" and ClassDB.class_exists("SpineSprite"):
		instance = ClassDB.instantiate("SpineSprite")
		if instance != null and instance.has_method("setup_projection"):
			instance.call("setup_projection", args, Callable(self, "_resolve_embed_resource"))
	else:
		var label := embed_type if not embed_type.is_empty() else str(args.get("src", args.get("nodeId", id)))
		warn_once("embed:" + label, "No Godot embed registered for '%s'; call register_embed(key, node_or_factory) or install the matching GDExtension." % [label])
	if instance is Node:
		if instance.get_parent() != null and instance.get_parent() != parent_node:
			instance.get_parent().remove_child(instance)
		if instance.get_parent() == null:
			parent_node.add_child(instance)
		if instance is Control and args.has("width") and args.has("height"):
			instance.size = Vector2(float(args.width), float(args.height))
	mounted_embeds[id] = {
		"type": embed_type,
		"node_id": node_id,
		"src": str(args.get("src", "")),
		"target_node_id": str(args.get("nodeId", "")),
		"method": method,
		"args": args.duplicate(true),
		"instance": instance,
		"owned": owned,
	}
	return {"value": null}

func _dispose_embed_mount(mount_id: String) -> void:
	if not mounted_embeds.has(mount_id): return
	var entry: Variant = mounted_embeds[mount_id]
	mounted_embeds.erase(mount_id)
	if entry is Dictionary:
		var instance: Variant = entry.get("instance")
		var owned: bool = bool(entry.get("owned", true))
		if is_instance_valid(instance):
			if owned and instance.has_method("dispose"): instance.call("dispose")
			if instance is Node:
				if instance.get_parent(): instance.get_parent().remove_child(instance)
				if owned: instance.queue_free()

func _file_call(method: String, args: Dictionary) -> Dictionary:
	var path: String = args.get("path", args.get("from", ""))
	if not path.begins_with("user://qua/") or not _safe_path(path): return {"error": "Invalid storage path"}
	path = _mapped_path(path)
	match method:
		"file_mkdir":
			if DirAccess.make_dir_recursive_absolute(path) != OK: return {"error": "Cannot create storage directory"}
		"file_delete":
			if FileAccess.file_exists(path) and DirAccess.remove_absolute(path) != OK: return {"error": "Cannot delete storage file"}
		"file_move":
			if not args.to.begins_with("user://qua/") or not _safe_path(args.to): return {"error": "Invalid storage destination"}
			var destination := _mapped_path(str(args.to))
			DirAccess.make_dir_recursive_absolute(destination.get_base_dir())
			if DirAccess.rename_absolute(path, destination) != OK: return {"error": "Cannot move storage file"}
		"file_list": return {"value": _list_files(path)}
	return {"value": null}

func _list_files(path: String) -> Array:
	var result: Array = []
	var directory := DirAccess.open(path)
	if not directory: return result
	for file in directory.get_files():
		if file.ends_with(".tmp"): continue
		var full := path.path_join(file)
		var handle := FileAccess.open(full, FileAccess.READ)
		result.append({"path": full.trim_prefix(_storage_prefix()), "size": handle.get_length(), "mtime": FileAccess.get_modified_time(full) * 1000})
	for child in directory.get_directories(): result.append_array(_list_files(path.path_join(child)))
	return result

func _audio_call(method: String, args: Dictionary) -> Dictionary:
	var id: String = args.get("id", "")
	var player: AudioStreamPlayer = audio.get(id)
	if method == "audio_listener":
		var v = args.get("value")
		if v is Dictionary:
			audio_listener = v
		else:
			audio_listener = {"positionX": 0.0, "positionY": 0.0, "positionZ": 0.0, "forwardX": 0.0, "forwardY": 0.0, "forwardZ": -1.0, "upX": 0.0, "upY": 1.0, "upZ": 0.0}
		for entry in audio_live.values():
			_apply_audio_listener(entry.track)
		return {"value": null}
	if method == "audio_create":
		if not resources.get(args.resource) is AudioStream: return {"error": "Missing Godot audio stream"}
		player = AudioStreamPlayer.new()
		player.stream = resources[args.resource].duplicate(true)
		var options: Dictionary = args.get("options", {})
		player.volume_linear = float(options.get("volume", 1))
		player.pitch_scale = maxf(0.01, float(options.get("playbackRate", 1)))
		player.bus = _audio_bus(options.get("bus", "Master"))
		player.set_meta("base_bus", player.bus)
		_audio_loop(player, player.stream, options.get("loop", false))
		player.finished.connect(func():
			if audio_live.has(id): return
			if player.get_meta("loop", false): player.play()
			else: events.append({"type": "audio-ended", "id": id}))
		audio[id] = player
		add_child(player)
		if options.has("spatial") and options.spatial is Dictionary:
			_apply_audio_spatial(id, player, options.spatial)
	elif method == "audio_bus_volume":
		var bus := AudioServer.get_bus_index(_audio_bus(args.bus))
		AudioServer.set_bus_volume_db(bus, linear_to_db(float(args.volume)))
	elif player:
		var live = audio_live.get(id)
		match method:
			"audio_play":
				if live != null and not live.playing and not player.stream_paused:
					live.track.reset()
					live.playing = true
				if player.stream_paused: player.stream_paused = false
				elif not player.playing: player.play()
			"audio_pause": player.stream_paused = true
			"audio_stop":
				if live == null: player.stop()
				else: _stop_live_audio(live)
			"audio_volume": player.volume_linear = maxf(0, float(args.value))
			"audio_loop": _audio_loop(player, player.stream if live == null else live.stream, args.value)
			"audio_rate":
				var rate := maxf(0.01, float(args.value))
				if live != null: live.rate = rate
				else: player.pitch_scale = rate
			"audio_seek":
				var seconds := float(args.value) / 1000.0
				if live != null:
					_seek_live_source(live, seconds)
					live.track.reset()
				else: player.seek(seconds)
			"audio_position":
				if live == null: return {"value": player.get_playback_position() * 1000.0}
				return {"value": (live.from if live.source == null else live.source.get_playback_position()) * 1000.0}
			"audio_spatial":
				var val = args.get("value")
				_apply_audio_spatial(id, player, val if val is Dictionary else {})
			"audio_effects":
				# The layout of TrackEffect::from_packed in quajs_audio_effects.
				var packed := PackedFloat64Array(args.value)
				if live == null and packed[1] > 0: live = _live_audio(id, player)
				if live != null and not live.track.set_effects(packed):
					push_warning("Godot cannot run the live effects of audio track " + id)
			"audio_dispose":
				audio_live.erase(id)
				audio.erase(id)
				# What rings on, or is still in the buffer after the end of the source.
				if live != null and not live.playing and player.playing and not player.stream_paused:
					audio_tails.append(live)
				else:
					player.stop()
					player.queue_free()
	return {"value": null}

func _apply_audio_listener(track: RefCounted) -> void:
	track.set_listener(PackedFloat64Array([
		float(audio_listener.get("positionX", 0.0)),
		float(audio_listener.get("positionY", 0.0)),
		float(audio_listener.get("positionZ", 0.0)),
		float(audio_listener.get("forwardX", 0.0)),
		float(audio_listener.get("forwardY", 0.0)),
		float(audio_listener.get("forwardZ", -1.0)),
		float(audio_listener.get("upX", 0.0)),
		float(audio_listener.get("upY", 1.0)),
		float(audio_listener.get("upZ", 0.0)),
	]))

# A track with a placement or effects is decoded here, treated by QuaAudioTrack and played by a generator.
func _live_audio(id: String, player: AudioStreamPlayer) -> Variant:
	if audio_live.has(id) or not ClassDB.class_exists("QuaAudioTrack"): return audio_live.get(id)
	var was_audible := player.playing and not player.stream_paused
	var track: RefCounted = ClassDB.instantiate("QuaAudioTrack")
	var generator := AudioStreamGenerator.new()
	generator.mix_rate = AudioServer.get_mix_rate()
	generator.buffer_length = 0.12
	track.open(int(generator.mix_rate))
	_apply_audio_listener(track)
	var live := {"player": player, "track": track, "stream": player.stream, "rate": player.pitch_scale, "playing": player.playing or player.stream_paused, "capacity": 0}
	_seek_live_source(live, player.get_playback_position())
	player.stop()
	player.pitch_scale = 1.0
	player.stream = generator
	if was_audible: player.play()
	audio_live[id] = live
	return live

# Godot cannot start a playback again that has reached its end, so the next frames come from a new one.
func _seek_live_source(live: Dictionary, seconds: float) -> void:
	live.source = null
	live.from = maxf(0.0, seconds)

func _apply_audio_spatial(id: String, player: AudioStreamPlayer, sp: Dictionary) -> void:
	var enabled := bool(sp.get("enabled", false)) and not bool(sp.get("bakedBinaural", false))
	var live = _live_audio(id, player) if enabled else audio_live.get(id)
	if live == null: return
	if not enabled:
		var off := PackedFloat64Array()
		off.resize(20)
		off.fill(0.0)
		live.track.set_spatial(off)
	else:
		var dm := 1.0
		var dm_str := str(sp.get("distanceModel", "inverse"))
		if dm_str == "linear": dm = 0.0
		elif dm_str == "exponential": dm = 2.0
		var room: Dictionary = sp.room if sp.get("room") is Dictionary else {}
		# The layout of SpatialParams::from_packed in quajs_audio_hrtf.
		live.track.set_spatial(PackedFloat64Array([
			1.0,
			1.0 if str(sp.get("panningModel", "hrtf")) == "equalpower" else 0.0,
			dm,
			float(sp.get("x", 0.0)),
			float(sp.get("y", 0.0)),
			float(sp.get("z", -1.0)),
			float(sp.get("orientationX", 0.0)),
			float(sp.get("orientationY", 0.0)),
			float(sp.get("orientationZ", 1.0)),
			float(sp.get("refDistance", 1.0)),
			float(sp.get("maxDistance", 10000.0)),
			float(sp.get("rolloffFactor", 1.0)),
			float(sp.get("coneInnerAngle", 360.0)),
			float(sp.get("coneOuterAngle", 360.0)),
			float(sp.get("coneOuterGain", 0.0)),
			0.0,
			float(room.get("sizeMeters", 5.0)),
			float(room.get("decayMs", 400.0)),
			float(room.get("damping", 0.5)),
			float(room.get("level", 0.0)),
		]))

func _pump_live_audio() -> void:
	for id in audio_live.keys():
		var live: Dictionary = audio_live[id]
		if not live.player.playing or live.player.stream_paused: continue
		var was_playing: bool = live.playing
		if not _fill_live_audio(live): live.player.stop()
		if was_playing and not live.playing: events.append({"type": "audio-ended", "id": id})
	for live in audio_tails.duplicate():
		if live.player.playing and _fill_live_audio(live): continue
		live.player.queue_free()
		audio_tails.erase(live)

# Returns false once the listener has heard everything.
func _fill_live_audio(live: Dictionary) -> bool:
	var playback: AudioStreamGeneratorPlayback = live.player.get_stream_playback()
	var free := playback.get_frames_available()
	live.capacity = maxi(live.capacity, free)
	var frames := PackedVector2Array()
	if live.playing and free > 0:
		if live.source == null:
			live.source = live.stream.instantiate_playback()
			live.source.start(live.from)
		frames = live.track.process(live.source.mix_audio(live.rate / AudioServer.playback_speed_scale, free))
		if frames.size() < free: _end_live_source(live)
	if not live.playing: frames.append_array(live.track.ring(free - frames.size()))
	if not frames.is_empty(): playback.push_buffer(frames)
	return live.playing or live.track.tail_frames() > 0 or free - frames.size() < live.capacity

func _end_live_source(live: Dictionary) -> void:
	live.playing = false
	live.track.finish()
	_seek_live_source(live, 0.0)

func _stop_live_audio(live: Dictionary) -> void:
	var player: AudioStreamPlayer = live.player
	var audible := player.playing and not player.stream_paused
	# A track that already ended plays out what it has.
	if audible and not live.playing: return
	_end_live_source(live)
	# A paused track is already silent; a playing one leaves its echoes and its room behind,
	# unless they are over before the buffer is.
	if not audible or live.track.tail_frames() <= live.capacity: player.stop()

func _drop_audio_tails() -> void:
	for entry in audio_tails:
		if is_instance_valid(entry.player):
			entry.player.stop()
			entry.player.queue_free()
	audio_tails.clear()

func _audio_bus(bus: String) -> String:
	if not standalone:
		var prefix := "QuaEngine" + str(get_instance_id()) + ":"
		var master := prefix + "Master"
		if AudioServer.get_bus_index(master) < 0:
			AudioServer.add_bus()
			AudioServer.set_bus_name(AudioServer.bus_count - 1, master)
			owned_audio_buses.append(master)
		if bus.to_lower() == "master": return master
		var name := prefix + bus
		if AudioServer.get_bus_index(name) < 0:
			AudioServer.add_bus()
			AudioServer.set_bus_name(AudioServer.bus_count - 1, name)
			AudioServer.set_bus_send(AudioServer.bus_count - 1, master)
			owned_audio_buses.push_front(name)
		return name
	if bus.to_lower() == "master": return "Master"
	if AudioServer.get_bus_index(bus) < 0:
		AudioServer.add_bus()
		AudioServer.set_bus_name(AudioServer.bus_count - 1, bus)
	return bus

func _audio_loop(player: AudioStreamPlayer, stream: AudioStream, enabled: bool) -> void:
	# Native decoder looping avoids a frame-sized gap from finished/play callbacks.
	if stream is AudioStreamWAV:
		if enabled and stream.loop_end <= stream.loop_begin:
			stream.loop_begin = 0
			# Godot also plays this frame, and one past the last frame clicks.
			stream.loop_end = roundi(stream.get_length() * stream.mix_rate) - 1
		stream.loop_mode = AudioStreamWAV.LOOP_FORWARD if enabled else AudioStreamWAV.LOOP_DISABLED
		player.set_meta("loop", false)
	elif stream is AudioStreamMP3 or stream is AudioStreamOggVorbis:
		stream.loop = enabled
		player.set_meta("loop", false)
	else:
		player.set_meta("loop", enabled)

func _capture_node(args: Dictionary) -> void:
	await RenderingServer.frame_post_draw
	var node: Control = nodes.get(args.get("node", ""))
	var result := {"type": "capture-ready", "id": args.id}
	if not is_instance_valid(node):
		result.error = "Capture node no longer exists"
	else:
		var image := get_viewport().get_texture().get_image()
		var bounds := Rect2i(node.get_global_rect())
		var viewport: Dictionary = args.get("viewport", {})
		if not viewport.is_empty(): bounds = Rect2i(int(viewport.x), int(viewport.y), int(viewport.width), int(viewport.height))
		var rect := bounds.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
		if rect.size.x <= 0 or rect.size.y <= 0:
			result.error = "Capture node is outside the viewport"
		else:
			image = image.get_region(rect)
			var options: Dictionary = args.get("options", {})
			var ratio := minf(1, minf(float(options.get("maxWidth", image.get_width())) / image.get_width(), float(options.get("maxHeight", image.get_height())) / image.get_height()))
			image.resize(maxi(1, int(image.get_width() * ratio)), maxi(1, int(image.get_height() * ratio)), Image.INTERPOLATE_LANCZOS)
			var mime: String = options.get("mimeType", "image/png")
			var bytes: PackedByteArray
			if mime == "image/jpeg": bytes = image.save_jpg_to_buffer(float(options.get("quality", 0.9)))
			elif mime == "image/webp": bytes = image.save_webp_to_buffer(false, float(options.get("quality", 0.9)))
			else:
				mime = "image/png"
				bytes = image.save_png_to_buffer()
			var path := "user://qua/.captures/" + str(get_instance_id()) + "/" + str(args.id) + ".bin"
			if bridge("write_bytes", path, bytes):
				result.merge({"path": path, "mimeType": mime, "width": image.get_width(), "height": image.get_height()})
			else: result.error = "Cannot write captured image"
	events.append(result)

func _refresh_fonts() -> void:
	for node in nodes.values():
		if node != self and is_instance_valid(node) and is_instance_valid(node.text_node):
			node.apply_text(node.text_value, node.text_style, node.text_rich)

func _is_bold(weight: String) -> bool:
	return weight == "bold" or int(weight) >= 600

func resolve_font(style: Dictionary) -> Font:
	var family: String = style.get("fontFamily", "")
	var weight: String = str(style.get("fontWeight", "400"))
	var slanted: bool = style.get("fontStyle", "normal") in ["italic", "oblique"]
	var key := family + "/" + weight + "/" + str(slanted) + "/" + str(style.get("letterSpacing", 0)) + "/" + str(style.get("fontSize", 24)) + "/" + str(style.get("lineHeight", 0))
	if font_variations.has(key): return font_variations[key]
	var selected: Font = ThemeDB.fallback_font
	var face := {}
	for candidate in family.split(","):
		var found := false
		for entry in fonts.values():
			if entry.options.get("family") == candidate.strip_edges().trim_prefix('"').trim_suffix('"'):
				selected = entry.font
				face = entry.options
				found = true
				if str(entry.options.get("weight", "400")) == weight: break
		if found: break
	var variation := FontVariation.new()
	variation.base_font = selected
	variation.spacing_glyph = int(style.get("letterSpacing", 0))
	# Like a browser, imitate the bold or slanted face a family does not have.
	if _is_bold(weight) and not _is_bold(str(face.get("weight", "400"))): variation.variation_embolden = 0.8
	if slanted and str(face.get("style", "normal")) == "normal": variation.variation_transform = Transform2D(Vector2(1, 0.2), Vector2(0, 1), Vector2.ZERO)
	if style.has("lineHeight"):
		# CSS line-height distributes leading around the font metrics. Label otherwise
		# suppresses a complete line when its native ascent/descent exceeds the box.
		var leading := floori(float(style.lineHeight) - selected.get_height(int(style.get("fontSize", 24))))
		variation.spacing_top = floori(leading / 2.0)
		variation.spacing_bottom = leading - variation.spacing_top
	font_variations[key] = variation
	return variation

func parse_color(value: Variant) -> Color:
	if value == null: return Color.TRANSPARENT
	var text := str(value).strip_edges()
	if text.begins_with("rgb"):
		var expression := RegEx.new()
		expression.compile("[0-9.]+")
		var parts := expression.search_all(text)
		if parts.size() >= 3: return Color(float(parts[0].get_string()) / 255, float(parts[1].get_string()) / 255, float(parts[2].get_string()) / 255, float(parts[3].get_string()) if parts.size() > 3 else 1)
	return Color.from_string(text, Color.TRANSPARENT)

func warn_once(key: String, message: String) -> void:
	if warnings.has(key): return
	warnings[key] = message
	push_warning(message)

# Explicit debug-only file transport for deterministic real-Godot input/capture tests.
# It offers no arbitrary JS/GDScript evaluation and is absent unless requested at launch.
func _review_request() -> void:
	var directory := DirAccess.open(review_dir.path_join("requests"))
	if not directory: return
	var files := directory.get_files()
	files.sort()
	for file in files:
		if not file.ends_with(".json"): continue
		review_busy = true
		var path := review_dir.path_join("requests").path_join(file)
		var request = JSON.parse_string(FileAccess.get_file_as_string(path))
		DirAccess.remove_absolute(path)
		var result: Dictionary = {}
		if not request is Dictionary:
			result = {"error": "Invalid review request"}
		else:
			match request.get("action"):
				"snapshot":
					var projected: Array = []
					for node in nodes.values():
						if node == self or not is_instance_valid(node): continue
						var rect: Rect2 = node.get_global_rect()
						projected.append({"id": node.projection_id, "name": node.name, "kind": node.projection_kind, "visible": node.is_visible_in_tree(), "bounds": {"x": rect.position.x, "y": rect.position.y, "width": rect.size.x, "height": rect.size.y}, "metadata": node.projection_metadata, "textDetails": {"rect": str(node.text_node.get_rect()), "fontHeight": node.text_node.get_theme_font("font").get_height(node.text_node.get_theme_font_size("font_size")), "lineCount": node.text_node.get_line_count(), "visibleLines": node.text_node.get_visible_line_count(), "style": node.text_style} if is_instance_valid(node.text_node) else {}, "text": node.text_node.text if is_instance_valid(node.text_node) else ""})
					result = {"engine": JSON.parse_string(vm.inspect()), "nodes": projected, "warnings": warnings.values(), "frame": frame_number, "audio": audio.keys(), "performance": {"targetFrameRate": Engine.max_fps, "vsyncMode": DisplayServer.window_get_vsync_mode(), "screenRefreshHz": DisplayServer.screen_get_refresh_rate(), "fps": Engine.get_frames_per_second(), "frameTimesMs": frame_times.duplicate(), "scriptTimesMs": script_times.duplicate(), "drawCalls": Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), "nodes": nodes.size()}, "size": {"width": size.x, "height": size.y}}
				"pointer":
					var event := InputEventMouseButton.new()
					event.position = Vector2(float(request.get("x", 0)), float(request.get("y", 0)))
					event.global_position = event.position
					event.button_index = MOUSE_BUTTON_LEFT
					event.pressed = request.get("pressed", true)
					Input.parse_input_event(event)
				"wheel":
					events.append({"kind": "pointer", "phase": "wheel", "x": request.get("x", 0), "y": request.get("y", 0), "metadata": {"deltaY": request.get("deltaY", 0)}})
				"key":
					var event := InputEventKey.new()
					event.keycode = OS.find_keycode_from_string(request.get("key", "Space"))
					event.physical_keycode = event.keycode
					event.pressed = request.get("pressed", true)
					Input.parse_input_event(event)
				"resize": get_window().size = Vector2i(int(request.get("width", 1280)), int(request.get("height", 720)))
				"capture":
					await RenderingServer.frame_post_draw
					var image := get_viewport().get_texture().get_image()
					var name: String = request.get("name", "capture.png")
					if name.get_file() != name or not name.ends_with(".png"):
						result = {"error": "Capture name must be a PNG filename"}
					else:
						var output := review_dir.path_join(name)
						var status := image.save_png(output)
						result = {"path": output, "width": image.get_width(), "height": image.get_height(), "status": status}
				"quit": get_tree().quit()
				_: result = {"error": "Unknown review action"}
		var response := FileAccess.open(review_dir.path_join("responses").path_join(file), FileAccess.WRITE)
		if response:
			response.store_string(JSON.stringify(result))
			response.close()
		review_busy = false
		return
