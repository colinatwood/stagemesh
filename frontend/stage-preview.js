(function () {
  "use strict";
  const radians = Math.PI / 180;
  const objectModels = new Map([
    ["performer", {color: "#b5bfff", parts: [[.28, .29, .64, .16], [.19, .19, .19, .80]]}],
    ["microphone", {color: "#72ede0", parts: [[.30, .30, .06, 0], [.045, .045, .71, .06], [.14, .17, .12, .77]]}],
    ["monitor", {color: "#b6ed9b", parts: [[.49, .34, .23, 0]]}],
    ["speaker", {color: "#ceb4ff", parts: [[.48, .39, .88, 0]]}],
    ["light", {color: "#ffd290", parts: [[.35, .33, .11, 0], [.30, .22, .27, .11]]}],
    ["marker", {color: "#ffa5c6", parts: [[.33, .33, .06, 0], [.08, .08, .44, .06]]}],
  ]);

  const paintStage = (ctx, width, height, items, angle, dimensions) => {
    const yaw = angle * radians;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const stageWidth = dimensions.width, stageDepth = dimensions.depth;
    const scaleX = stageWidth / 12, scaleY = stageDepth / 8;
    const cameraDistance = Math.max(16, Math.hypot(stageWidth, stageDepth) * 1.53);
    const stagePoint = ([x, y, z]) => [x * scaleX, y * scaleY, z];
    const cameraPoint = ([x, y, z]) => {
      const depth = x * sin + y * cos;
      const perspective = cameraDistance / (cameraDistance - depth * .83 - z * .55);
      return [(x * cos - y * sin) * perspective, (depth * .55 - z * .83) * perspective];
    };
    const corners = [[-6, -4], [6, -4], [6, 4], [-6, 4]];
    const extent = corners.flatMap(([x, y]) => [cameraPoint(stagePoint([x, y, 2.7])), cameraPoint(stagePoint([x, y, -.6]))]);
    const minX = Math.min(...extent.map(point => point[0])), maxX = Math.max(...extent.map(point => point[0]));
    const minY = Math.min(...extent.map(point => point[1])), maxY = Math.max(...extent.map(point => point[1]));
    const scale = Math.min((width * .88) / (maxX - minX), (height * .79) / (maxY - minY));
    const project = (point) => {
      const [x, y] = cameraPoint(point);
      return [width / 2 + (x - (minX + maxX) / 2) * scale, height / 2 + (y - (minY + maxY) / 2) * scale];
    };
    const path = (points) => {
      ctx.beginPath();
      points.forEach((point, i) => {
        const [x, y] = project(point);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
    };
    const face = (points, color, edge) => {
      path(points); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
      if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke(); }
    };
    const line = (points, color, weight = 1) => {
      path(points); ctx.strokeStyle = color; ctx.lineWidth = weight; ctx.stroke();
    };
    const box = (x, y, base, w, d, h, color, rotation = 0) => {
      const c = Math.cos(rotation), s = Math.sin(rotation);
      const top = [[-w/2, -d/2], [w/2, -d/2], [w/2, d/2], [-w/2, d/2]]
        .map(([dx, dy]) => [x + dx*c - dy*s, y + dx*s + dy*c, base + h]);
      const bottom = top.map(point => [point[0], point[1], base]);
      // Draw the visible side faces before the top.
      for (let i = 0; i < top.length; i++) {
        const next = (i + 1) % top.length;
        if (project(top[next])[0] < project(top[i])[0]) {
          face([top[i], top[next], bottom[next], bottom[i]], color + "4f", color + "85");
        }
      }
      face(top, color + "ab", color);
    };

    const stageLine = (points, color, weight) => line(points.map(stagePoint), color, weight);
    const stageBox = (x, y, base, w, d, h, color) =>
      box(x * scaleX, y * scaleY, base, w * scaleX, d * scaleY, h, color);

    ctx.clearRect(0, 0, width, height);
    stageBox(0, 0, -.48, 12, 8, .48, "#5975a6");
    face(corners.map(([x, y]) => stagePoint([x, y, 0])), "#1c2842", "#87a0c6");

    // Clip the decorative wash to the stage surface.
    ctx.save();
    path(corners.map(([x, y]) => stagePoint([x, y, 0]))); ctx.closePath(); ctx.clip();
    for (const [x, color] of [[-3.6, "#b485ff"], [3.6, "#5dd8ef"]]) {
      const [px, py] = project(stagePoint([x, -3, 0]));
      const glow = ctx.createRadialGradient(px, py, 0, px, py, scale * stageWidth / 3);
      glow.addColorStop(0, color + "6b"); glow.addColorStop(1, color + "00");
      ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);
    }
    for (let x = -5; x < 6; x++) stageLine([[x, -4, 0], [x, 4, 0]], "#b1cbff26");
    for (let y = -3; y < 4; y++) stageLine([[-6, y, 0], [6, y, 0]], "#b1cbff26");
    ctx.restore();

    for (const x of [-5.85, 5.85]) stageBox(x, -3.85, 0, .14, .14, 2.55, "#7487b4");
    stageBox(0, -3.85, 2.45, 11.8, .19, .18, "#8da4c8");
    for (let section = 0; section < 19; section++) {
      const x = -5.7 + section * .6;
      stageLine([[x, -3.73, 2.45], [x + .3, -3.73, 2.63], [x + .6, -3.73, 2.45]], "#b1c1df94");
    }
    for (const [x, color] of [[-4.6, "#c595ff"], [-2.6, "#c595ff"], [2.6, "#78ddff"], [4.6, "#78ddff"]]) {
      const [lampX, lampY] = project(stagePoint([x, -3.62, 2.23]));
      const [poolX, poolY] = project(stagePoint([x * .78, -.5, 0]));
      const beam = ctx.createLinearGradient(lampX, lampY, poolX, poolY);
      beam.addColorStop(0, color + "48");
      beam.addColorStop(1, color + "00");
      path([[x, -3.62, 2.25], [x * .78 - .9, -.15, 0], [x * .78 + .9, -.85, 0]].map(stagePoint));
      ctx.closePath(); ctx.fillStyle = beam; ctx.fill();
      stageBox(x, -3.72, 2.25, .26, .24, .21, color);
    }
    stageLine([[-6, 4, -.05], [6, 4, -.05]], "#a5e8ff", 2);
    for (let row = 0; row < 3; row++) {
      for (let seat = -5; seat <= 5; seat += .69) {
        const [x, y] = project(stagePoint([seat, 4.8 + row * .45, -.48]));
        ctx.beginPath(); ctx.ellipse(x, y, 2.5, 1.35, 0, 0, Math.PI * 2);
        ctx.fillStyle = "#a7b9e44d"; ctx.fill();
      }
    }

    const placements = items.map(item => ({item, x: (item.x / 100 - .5) * stageWidth, y: (item.y / 100 - .5) * stageDepth}));
    placements.sort((a, b) => (a.x - b.x) * sin + (a.y - b.y) * cos);
    const labels = [];
    for (const {item, x, y} of placements) {
      const {color, parts} = objectModels.get(item.type) ?? objectModels.get("marker");
      const heading = (item.rotation || 0) * radians;
      const [px, py] = project([x, y, 0]);
      ctx.beginPath(); ctx.ellipse(px, py, scale * .29, scale * .13, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#060913aa"; ctx.fill();
      for (const [w, d, h, base] of parts) box(x, y, base, w, d, h, color, heading);
      line([[x, y, 0], [x + .48 * Math.sin(heading), y - .48 * Math.cos(heading), 0]], color, 1.5);
      labels.push({label: item.label, color, point: project([x, y, parts.at(-1)[2] + parts.at(-1)[3] + .15])});
    }

    ctx.font = "600 11px system-ui"; ctx.textBaseline = "middle"; ctx.textAlign = "center";
    const visibleLabels = [];
    for (const {label, color, point: [x, y]} of labels.reverse()) {
      const w = Math.min(118, ctx.measureText(label).width) + 14;
      const bounds = {left: x - w/2, right: x + w/2, top: y - 18, bottom: y};
      if (visibleLabels.some(other => bounds.left < other.right && bounds.right > other.left &&
          bounds.top < other.bottom && bounds.bottom > other.top)) continue;
      visibleLabels.push(bounds);
      ctx.fillStyle = "#090e1af5"; ctx.fillRect(bounds.left, bounds.top, w, 18);
      ctx.fillStyle = color; ctx.fillRect(bounds.left, bounds.top, 2, 18);
      ctx.fillStyle = "#edf3ff"; ctx.fillText(label, x + 1, y - 9, w - 12);
    }
  };

  const create = ({objects, dimensions, canOpen, report}) => {
    const q = id => document.getElementById(id);
    const panel = q("stagePerspective"), canvas = q("stageRender");
    const ctx = canvas?.getContext("2d");
    if (!ctx || typeof ResizeObserver !== "function") return null;
    const plan = q("stagePlan"), planButton = q("stagePlanButton"), perspectiveButton = q("stagePerspectiveButton");
    const grid = q("templateGridToggle"), angle = q("stageCameraAngle"), reset = q("stageCameraReset");
    const summary = q("stagePerspectiveSummary");
    const details = q("stageObjectDetails");
    const list = q("stageObjectList");
    const empty = q("stageObjectDetailsEmpty");
    const coordinate = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2});
    const updateObjectList = () => {
      if (!details.open || panel.hidden) return;
      const items = objects();
      empty.hidden = items.length > 0;
      list.hidden = items.length === 0;
      list.replaceChildren(...items.map(item => {
        const row = document.createElement("li");
        row.textContent = `${item.label} (${item.type}). X ${coordinate.format(item.x)}%, Y ${coordinate.format(item.y)}%, heading ${coordinate.format(item.rotation || 0)}°. ${coordinate.format(item.x * dimensions().width / 100)} m from left, ${coordinate.format(item.y * dimensions().depth / 100)} m from upstage.`;
        return row;
      }));
    };
    const draw = () => {
      const {width, height} = canvas.getBoundingClientRect();
      if (panel.hidden || !width || !height) return;
      const density = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      ctx.setTransform(density, 0, 0, density, 0, 0);
      paintStage(ctx, width, height, objects(), Number(angle.value), dimensions());
    };
    let frame = 0;
    const scheduleDraw = () => {
      if (panel.hidden || frame) return;
      frame = requestAnimationFrame(() => { frame = 0; draw(); });
    };
    const setView = (perspective) => {
      panel.hidden = !perspective;
      plan.hidden = grid.hidden = perspective;
      planButton.setAttribute("aria-pressed", String(!perspective));
      perspectiveButton.setAttribute("aria-pressed", String(perspective));
      if (perspective) refresh();
    };
    const refresh = () => {
      if (panel.hidden) return;
      if (!canOpen()) { setView(false); return; }
      const count = objects().length;
      summary.textContent = `${count} stage ${count === 1 ? "object" : "objects"}. Edit in Plan view.`;
      updateObjectList();
      scheduleDraw();
    };
    details.addEventListener("toggle", updateObjectList);
    planButton.addEventListener("click", () => setView(false));
    perspectiveButton.addEventListener("click", () => {
      if (canOpen()) setView(true);
      else report("Save or cancel the current placement before opening Perspective.");
    });
    const readout = q("stageCameraReadout");
    const updateAngle = () => {
      const degrees = Number(angle.value);
      const direction = degrees < 0 ? "left" : "right";
      readout.textContent = `${degrees < 0 ? "−" : degrees > 0 ? "+" : ""}${Math.abs(degrees)}°`;
      angle.setAttribute("aria-valuetext", degrees ? `${Math.abs(degrees)} degrees ${direction}` : "Centered");
      scheduleDraw();
    };
    angle.addEventListener("input", updateAngle);
    reset.addEventListener("click", () => { angle.value = angle.defaultValue; updateAngle(); });
    new ResizeObserver(scheduleDraw).observe(canvas);
    planButton.parentElement.hidden = false;
    return {refresh};
  };
  globalThis.StageMeshStagePreview = {create};
}());
