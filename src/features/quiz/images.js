import { esc, icon } from "../../shared/dom.js";

function source(value) {
  if (/^[a-f0-9]{64}$/.test(value)) return "/api/quiz/images/" + value;
  return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : "";
}

export function questionImage(q) {
  const url = q.image && source(q.image);
  return url
    ? `<img class="qw-image" src="${esc(url)}" alt="题目配图" loading="lazy">`
    : "";
}

export function imageFields() {
  return `<section class="qd-image">
    <div class="qw-actions">
      <button type="button" class="outline" data-img="upload">${icon("image-plus")}添加题图</button>
      <input type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="选择题图">
      <small>JPG、PNG 或 WebP，最多 10 MB</small>
    </div>
    <div class="qd-image-edit" hidden>
      <div class="qd-frame"><img alt="编辑题图" draggable="false"><span hidden></span></div>
      <div class="qw-actions">
        <button type="button" data-img="rotate">旋转 90°</button>
        <button type="button" data-img="crop">裁剪</button>
        <button type="button" data-img="undo">撤销编辑</button>
        <button type="button" data-img="remove" class="danger-link">移除</button>
      </div>
      <label class="choice"><input type="checkbox" name="vision">允许 AI 解析这张题图</label>
      <div class="qw-actions"><button type="button" data-act="qw-analyze" class="outline" disabled>识别题目</button><small>仅点击识别时发送给当前模型，确认后再填入。</small></div>
      <div class="qd-recognition"></div>
    </div>
    <small role="status"></small>
  </section>`;
}

function encode(image, rect, rotate = false) {
  const { x, y, width, height } = rect;
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1920 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)),
    h = Math.max(1, Math.round(height * scale));
  canvas.width = rotate ? h : w;
  canvas.height = rotate ? w : h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (rotate) {
    ctx.translate(h, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.drawImage(image, x, y, width, height, 0, 0, w, h);
  for (const quality of [0.92, 0.84, 0.72, 0.58]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.startsWith("data:image/jpeg;") && url.length < 1800000) return url;
  }
  throw Error("题图过大，请缩小图片后再试。");
}

export function bindImage(form, q, update) {
  const host = form.querySelector(".qd-image");
  const edit = host.querySelector(".qd-image-edit");
  const file = host.querySelector('[type="file"]');
  const frame = host.querySelector(".qd-frame");
  const img = frame.querySelector("img");
  const box = frame.querySelector("span");
  const button = (key) => host.querySelector(`[data-img="${key}"]`);
  const status = host.querySelector('[role="status"]');
  const analyze = host.querySelector('[data-act="qw-analyze"]');
  const consent = form.elements.vision;
  const undo = [];
  let crop = false,
    start,
    rect;
  const closeCrop = () => {
    crop = false;
    start = rect = null;
    frame.classList.remove("cropping");
    button("crop").textContent = "裁剪";
    box.hidden = true;
    status.textContent = "";
  };
  const refresh = () => {
    closeCrop();
    edit.hidden = !q.image;
    if (q.image) img.src = source(q.image);
    else img.removeAttribute("src");
    button("upload").lastChild.textContent = q.image ? "更换题图" : "添加题图";
    button("undo").disabled = !undo.length;
    consent.checked = false;
    analyze.disabled = true;
  };
  const change = (image, back = false) => {
    if (!back && q.image) {
      undo.push(q.image);
      if (undo.length > 6) undo.shift();
    }
    if (image) q.image = image;
    else {
      delete q.image;
      undo.length = 0;
    }
    refresh();
    update();
  };
  consent.onchange = () => {
    analyze.disabled = !consent.checked;
  };
  button("upload").onclick = () => file.click();
  file.oninput = (event) => event.stopPropagation();
  file.onchange = async () => {
    const input = file.files[0];
    file.value = "";
    if (!input) return;
    const url = URL.createObjectURL(input);
    const save = document.querySelector('[data-act="qw-created"]');
    const image = new Image();
    save.disabled = button("upload").disabled = true;
    try {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(input.type) ||
        input.size > 10 * 1024 * 1024
      )
        throw Error("请选择 10 MB 以内的 JPG、PNG 或 WebP 图片。");
      image.src = url;
      await image.decode();
      if (host.isConnected)
        change(
          encode(image, {
            x: 0,
            y: 0,
            width: image.naturalWidth,
            height: image.naturalHeight,
          }),
        );
    } catch (e) {
      status.textContent =
        e.name === "EncodingError" ? "图片无法读取，请更换文件。" : e.message;
    } finally {
      URL.revokeObjectURL(url);
      save.disabled = button("upload").disabled = false;
    }
  };
  button("remove").onclick = () => change(null);
  button("undo").onclick = () => change(undo.pop(), true);
  const transform = (rotate) => {
    if (!img.naturalWidth) {
      status.textContent = "请等待题图载入。";
      return;
    }
    try {
      change(
        encode(
          img,
          rotate
            ? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight }
            : rect,
          rotate,
        ),
      );
    } catch (error) {
      status.textContent = error.message;
    }
  };
  button("rotate").onclick = () => transform(true);
  button("crop").onclick = () => {
    if (crop && rect) return transform(false);
    if (crop) return closeCrop();
    crop = true;
    frame.classList.add("cropping");
    button("crop").textContent = "取消裁剪";
    status.textContent = "在图上拖出要保留的区域，再点击应用裁剪。";
  };
  const point = (e) => {
    const r = img.getBoundingClientRect();
    const bound = (v) => Math.max(0, Math.min(1, v));
    return [
      bound((e.clientX - r.left) / r.width),
      bound((e.clientY - r.top) / r.height),
    ];
  };
  frame.onpointerdown = (e) => {
    if (!crop || !e.isPrimary) return;
    frame.setPointerCapture(e.pointerId);
    start = point(e);
    box.hidden = true;
    rect = null;
    button("crop").textContent = "取消裁剪";
  };
  frame.onpointermove = (e) => {
    if (!start || !e.isPrimary) return;
    const [a, b] = point(e);
    const x = Math.min(start[0], a),
      y = Math.min(start[1], b);
    const w = Math.abs(a - start[0]),
      h = Math.abs(b - start[1]);
    const width = w * img.naturalWidth,
      height = h * img.naturalHeight;
    rect =
      width >= 8 && height >= 8
        ? { x: x * img.naturalWidth, y: y * img.naturalHeight, width, height }
        : null;
    box.hidden = !rect;
    box.style.cssText = `left:${100 * x}%;top:${100 * y}%;width:${100 * w}%;height:${100 * h}%`;
    button("crop").textContent = rect ? "应用裁剪" : "取消裁剪";
  };
  frame.onpointerup = frame.onpointercancel = () => {
    start = null;
  };
  refresh();
}
