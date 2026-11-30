function createPhotoViewer(dialog) {
  dialog.innerHTML = '<div class="viewer-stage"><img draggable="false" alt=""></div>' +
    '<div class="viewer-top"><button data-close aria-label="Đóng">✕</button><strong></strong><a class="button" target="_blank" rel="noopener">Tải tệp gốc</a><button data-like>♡ Chọn ảnh</button></div>' +
    '<button data-prev aria-label="Ảnh trước">‹</button><button data-next aria-label="Ảnh sau">›</button>' +
    '<div class="viewer-controls"><button data-minus aria-label="Thu nhỏ">−</button><button data-reset aria-label="Về kích thước vừa khung">100%</button><button data-plus aria-label="Phóng to">+</button></div><p class="viewer-message" role="status"></p>';
  const get = selector => dialog.querySelector(selector);
  const stage = get('.viewer-stage');
  const image = get('img');
  const message = get('.viewer-message');
  const pointers = new Map();
  let entries = [], index = 0, scale = 1, x = 0, y = 0;
  let baseWidth = 0, baseHeight = 0;
  let onToggle, getChoice;

  function draw() {
    const maxX = Math.max(0, (baseWidth * scale - stage.clientWidth) / 2);
    const maxY = Math.max(0, (baseHeight * scale - stage.clientHeight) / 2);
    x = Math.max(-maxX, Math.min(maxX, x));
    y = Math.max(-maxY, Math.min(maxY, y));
    image.style.transform = 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
    get('[data-reset]').textContent = Math.round(scale * 100) + '%';
  }
  function fit() {
    if (!image.naturalWidth || !dialog.open) return;
    const ratio = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight, 1);
    baseWidth = image.naturalWidth * ratio;
    baseHeight = image.naturalHeight * ratio;
    image.style.width = baseWidth + 'px';
    image.style.height = baseHeight + 'px';
    draw();
  }
  function zoom(next, clientX, clientY, shiftX = 0, shiftY = 0) {
    const rect = stage.getBoundingClientRect();
    const anchorX = (clientX ?? rect.left + rect.width / 2) - rect.left - rect.width / 2;
    const anchorY = (clientY ?? rect.top + rect.height / 2) - rect.top - rect.height / 2;
    const target = Math.min(8, Math.max(1, next));
    x = anchorX - (anchorX - x) * target / scale + shiftX;
    y = anchorY - (anchorY - y) * target / scale + shiftY;
    scale = target;
    draw();
  }
  function refreshChoice() {
    const button = get('[data-like]');
    button.hidden = !onToggle;
    if (!onToggle) return;
    const choice = getChoice(entries[index]);
    button.disabled = !choice.editable;
    button.textContent = choice.sent ? '✓ Đã gửi' : choice.picked ? '♥ Đã chọn' : '♡ Chọn ảnh';
    button.setAttribute('aria-pressed',String(choice.sent || choice.picked));
  }
  function show(position) {
    index = Math.max(0, Math.min(entries.length - 1, position));
    const item = entries[index];
    pointers.clear();
    x = y = 0;
    scale = 1;
    message.textContent = '';
    image.alt = item.name;
    image.hidden = false;
    image.dataset.fallback = item.thumb || '';
    image.src = item.large;
    get('strong').textContent = item.name + ' · ' + (index + 1) + '/' + entries.length;
    const download = get('a');
    download.hidden = !item.download;
    if (item.download) download.href = item.download;
    get('[data-prev]').disabled = index === 0;
    get('[data-next]').disabled = index === entries.length - 1;
    refreshChoice();
    draw();
  }
  image.onload = fit;
  image.onerror = () => {
    const fallback = image.dataset.fallback;
    if (fallback && image.getAttribute('src') !== fallback) {
      image.src = fallback;
      message.textContent = 'Đang dùng ảnh xem trước của Drive.';
      return;
    }
    image.hidden = true;
    message.textContent = 'Drive chưa có bản xem trước. Hãy tải tệp gốc để kiểm tra ảnh.';
  };
  stage.addEventListener('wheel', event => {
    event.preventDefault();
    zoom(scale * Math.exp(-event.deltaY * (event.deltaMode ? 0.035 : 0.002)),event.clientX,event.clientY);
  },{passive:false});
  stage.onpointerdown = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pointers.size >= 2) return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
  };
  stage.onpointermove = event => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const after = {x:event.clientX,y:event.clientY};
    pointers.set(event.pointerId,after);
    if (pointers.size === 2) {
      const other = Array.from(pointers.entries()).find(([id]) => id !== event.pointerId)[1];
      const distance = Math.hypot(before.x - other.x,before.y - other.y);
      if (distance) zoom(scale * Math.hypot(after.x - other.x,after.y - other.y) / distance,
        (before.x + other.x) / 2,(before.y + other.y) / 2,(after.x - before.x) / 2,(after.y - before.y) / 2);
    } else {
      x += after.x - before.x;
      y += after.y - before.y;
      draw();
    }
  };
  stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = event => pointers.delete(event.pointerId);
  stage.ondblclick = event => zoom(scale > 1 ? 1 : 2,event.clientX,event.clientY);
  get('[data-close]').onclick = () => dialog.close();
  get('[data-prev]').onclick = () => show(index - 1);
  get('[data-next]').onclick = () => show(index + 1);
  get('[data-plus]').onclick = () => zoom(scale * 1.25);
  get('[data-minus]').onclick = () => zoom(scale / 1.25);
  get('[data-reset]').onclick = () => zoom(1);
  get('[data-like]').onclick = () => {
    onToggle(entries[index]);
    refreshChoice();
  };
  dialog.addEventListener('keydown',event => {
    if (event.key === 'ArrowLeft') show(index - 1);
    if (event.key === 'ArrowRight') show(index + 1);
  });
  dialog.addEventListener('close',() => pointers.clear());
  window.addEventListener('resize',fit);
  return (items, position, toggle, choice) => {
    entries = items;
    if (!entries.length) return;
    onToggle = toggle;
    getChoice = choice;
    dialog.showModal();
    show(position);
  };
}
function bindPhotoFrame(input, grid) {
  const frame = grid.parentElement;
  function resize() {
    const tile = grid.querySelector(':scope > :not([hidden])');
    const requested = Number(input.value);
    if (!tile || requested <= 0 || !grid.clientWidth) {
      frame.style.maxHeight = '';
      return;
    }
    const style = getComputedStyle(grid);
    const columns = Math.max(1,style.gridTemplateColumns.trim().split(/\s+/).filter(track => parseFloat(track) > 0).length);
    const rows = Math.ceil(requested / columns);
    const gap = parseFloat(style.rowGap) || 0;
    const margin = parseFloat(style.marginTop) || 0;
    frame.style.maxHeight = Math.ceil(rows * tile.getBoundingClientRect().height + (rows - 1) * gap + margin) + 'px';
  }
  input.addEventListener('input',resize);
  new ResizeObserver(resize).observe(grid);
  resize();
}
