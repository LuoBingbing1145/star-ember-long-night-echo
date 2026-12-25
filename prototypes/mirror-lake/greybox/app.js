/* 灰盒界面逻辑：由 build.mjs 与 rules.js / puzzles.js / session.js 拼接为单文件脚本。
   不联网、不写浏览器存储；所有状态只在本页内存中。依赖捆绑作用域里的 PUZZLES、MirrorLakeSession。 */

var gbSvgNs = 'http://www.w3.org/2000/svg';

var gbEls = {
  intro: document.getElementById('intro'),
  game: document.getElementById('game'),
  summary: document.getElementById('summary'),
  startBtn: document.getElementById('startBtn'),
  restartBtn: document.getElementById('restartBtn'),
  levelNav: document.getElementById('levelNav'),
  boardColumn: document.getElementById('boardColumn'),
  board: document.getElementById('board'),
  reflection: document.getElementById('reflection'),
  reflectionSvg: document.getElementById('reflectionSvg'),
  reflectionMask: document.getElementById('reflectionMask'),
  sceneMeta: document.getElementById('sceneMeta'),
  levelTitle: document.getElementById('levelTitle'),
  goalText: document.getElementById('goalText'),
  lightOrder: document.getElementById('lightOrder'),
  feedback: document.getElementById('feedback'),
  feedbackText: document.getElementById('feedbackText'),
  mirrorButtons: document.getElementById('mirrorButtons'),
  strikeBtn: document.getElementById('strikeBtn'),
  resetBtn: document.getElementById('resetBtn'),
  nextBtn: document.getElementById('nextBtn'),
  clueText: document.getElementById('clueText'),
  hintOutput: document.getElementById('hintOutput'),
  whisperBtn: document.getElementById('whisperBtn'),
  explicitBtn: document.getElementById('explicitBtn'),
  hideReflectionBtn: document.getElementById('hideReflectionBtn'),
  summaryBody: document.getElementById('summaryBody'),
  summaryTotal: document.getElementById('summaryTotal'),
  summaryText: document.getElementById('summaryText')
};

var gbSession = null;

var gbUi = {
  reflectionHidden: false,
  rejected: [],
  focus: null,
  feedback: { kind: 'neutral', text: '' },
  hintLevel: 0,
  levelStart: 0,
  stats: null
};

function gbFreshStats() {
  var levels = {};
  for (var i = 0; i < PUZZLES.length; i += 1) {
    var puzzle = PUZZLES[i];
    levels[puzzle.id] = { rotations: 0, strikes: 0, resets: 0, hintLevel: 0, timeMs: null, solved: false };
  }
  return { startedAt: Date.now(), levels: levels, reflectionMaskUsed: false };
}

function gbCurrentStats() {
  return gbUi.stats.levels[gbSession.currentPuzzle.id];
}

function gbLightName(puzzle, id) {
  for (var i = 0; i < puzzle.lights.length; i += 1) {
    if (puzzle.lights[i].id === id) return puzzle.lights[i].name;
  }
  return id;
}

function gbFeedbackFor(result) {
  var puzzle = gbSession.currentPuzzle;
  if (result.type === 'solved') return puzzle.successText;
  if (result.type === 'progress') {
    var newly = result.newlyLit.map(function (id) { return gbLightName(puzzle, id); });
    var remaining = puzzle.requiredOrder.filter(function (id) {
      return result.litLights.indexOf(id) === -1;
    }).map(function (id) { return gbLightName(puzzle, id); });
    return '有灯应和了：' + newly.join('、') + '亮了。还差 ' + remaining.join('、') + '；已亮的灯会留在这一节。';
  }
  if (result.type === 'wrong-order') {
    if (result.rejected.indexOf('tide') !== -1) {
      return '满月灯没有接应——它记得顺序：先唤醒月牙灯，再来找它。（这次没有点亮新灯）';
    }
    var names = result.rejected.map(function (id) { return gbLightName(puzzle, id); });
    return names.join('、') + '没有接应——先按灯座上的先后刻纹来。';
  }
  var encountered = result.trace.encounteredLights;
  var onlyKnown = encountered.length > 0 && encountered.every(function (id) {
    return result.litLights.indexOf(id) !== -1;
  });
  if (onlyKnown) return '回响只经过了已经亮起的灯，没有新的回应。换一面日晷镜试试。';
  return '回响顺着花链走了一段，没有灯接应。先看看水面的倒影，再调整日晷镜。';
}

function gbStartTrial() {
  gbSession = new MirrorLakeSession(PUZZLES);
  gbUi.reflectionHidden = false;
  gbUi.rejected = [];
  gbUi.focus = null;
  gbUi.hintLevel = 0;
  gbUi.levelStart = Date.now();
  gbUi.stats = gbFreshStats();
  gbUi.feedback = { kind: 'neutral', text: '第 1 关「初响」：先看场景与倒影，再决定要不要共鸣。' };
  gbEls.intro.hidden = true;
  gbEls.summary.hidden = true;
  gbEls.game.hidden = false;
  gbRender();
  window.scrollTo(0, 0);
}

function gbDoStrike() {
  if (!gbSession || gbSession.bridgeRaised) return;
  var result = gbSession.strike();
  var stats = gbCurrentStats();
  stats.strikes += 1;
  gbUi.rejected = result.type === 'wrong-order' ? result.rejected.slice() : [];
  gbUi.feedback = { kind: result.type, text: gbFeedbackFor(result) };
  if (result.type === 'solved') {
    stats.solved = true;
    stats.timeMs = Date.now() - gbUi.levelStart;
  }
  gbUi.focus = { kind: 'source' };
  gbRender();
}

function gbDoRotate(mirrorId) {
  if (!gbSession || gbSession.bridgeRaised) return;
  var rotation = gbSession.rotateMirror(mirrorId);
  if (!rotation.ok) return;
  var stats = gbCurrentStats();
  stats.rotations += 1;
  gbUi.rejected = [];
  var idx = gbSession.currentPuzzle.mirrors.findIndex(function (m) { return m.id === mirrorId; }) + 1;
  gbUi.feedback = { kind: 'neutral', text: '日晷镜 ' + idx + ' 转成了「' + rotation.to + '」。看水面的倒影改道了吗？' };
  gbUi.focus = { kind: 'mirror', mirrorId: mirrorId };
  gbRender();
}

function gbDoReset() {
  if (!gbSession || gbSession.bridgeRaised) return;
  var stats = gbCurrentStats();
  var result = gbSession.resetSection();
  if (result.changed) stats.resets += 1;
  gbUi.rejected = [];
  gbUi.focus = null;
  gbUi.feedback = {
    kind: 'neutral',
    text: result.changed ? '已回到本节开始：日晷镜复位，未完成的亮灯清空。' : '本节已经在开始状态，没有需要重置的进展。'
  };
  gbRender();
}

function gbDoNext() {
  if (!gbSession || !gbSession.bridgeRaised) return;
  var result = gbSession.nextPuzzle();
  if (result.ok && result.type === 'advanced') {
    gbUi.rejected = [];
    gbUi.hintLevel = 0;
    gbUi.reflectionHidden = false;
    gbUi.focus = null;
    gbUi.levelStart = Date.now();
    gbUi.feedback = { kind: 'neutral', text: '第 ' + (gbSession.currentIndex + 1) + ' 关「' + gbSession.currentPuzzle.title + '」开始：留意这一关有什么新变化。' };
    gbRender();
    window.scrollTo(0, 0);
    return;
  }
  if (result.type === 'finished') gbShowSummary();
}

function gbShowWhisper() {
  if (!gbSession || gbSession.bridgeRaised) return;
  var stats = gbCurrentStats();
  stats.hintLevel = Math.max(stats.hintLevel, 1);
  gbUi.hintLevel = Math.max(gbUi.hintLevel, 1);
  gbUi.focus = null;
  gbRender();
}

function gbShowExplicit() {
  if (!gbSession || gbSession.bridgeRaised) return;
  var stats = gbCurrentStats();
  stats.hintLevel = Math.max(stats.hintLevel, 2);
  gbUi.hintLevel = Math.max(gbUi.hintLevel, 2);
  gbUi.focus = null;
  gbRender();
}

function gbToggleReflection() {
  if (!gbSession) return;
  gbUi.reflectionHidden = !gbUi.reflectionHidden;
  if (gbUi.stats && gbUi.reflectionHidden) gbUi.stats.reflectionMaskUsed = true;
  gbUi.focus = null;
  gbRender();
}

function gbRenderNav() {
  gbEls.levelNav.replaceChildren();
  for (var i = 0; i < PUZZLES.length; i += 1) {
    var p = PUZZLES[i];
    var chip = document.createElement('span');
    chip.className = 'level-chip';
    if (gbSession.isCompleted(p.id)) chip.classList.add('done');
    if (i === gbSession.currentIndex) {
      chip.classList.add('current');
      chip.setAttribute('aria-current', 'step');
    }
    var no = document.createElement('span');
    no.className = 'chip-no';
    no.textContent = String(i + 1);
    chip.append(no, document.createTextNode(p.title));
    gbEls.levelNav.append(chip);
  }
}

function gbRenderLightOrder(puzzle) {
  gbEls.lightOrder.replaceChildren();
  for (var i = 0; i < puzzle.requiredOrder.length; i += 1) {
    var id = puzzle.requiredOrder[i];
    var light = null;
    for (var j = 0; j < puzzle.lights.length; j += 1) {
      if (puzzle.lights[j].id === id) { light = puzzle.lights[j]; break; }
    }
    var lit = gbSession.litLights.has(id);
    var pill = document.createElement('span');
    pill.className = 'order-pill' + (lit ? ' lit' : '');
    pill.textContent = (light ? light.glyph + ' ' + light.name : id) + ' · ' + (i === 0 ? '先' : '后') + ' · ' + (lit ? '已亮' : '待亮');
    gbEls.lightOrder.append(pill);
    if (i < puzzle.requiredOrder.length - 1) {
      var arrow = document.createElement('span');
      arrow.className = 'order-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      gbEls.lightOrder.append(arrow);
    }
  }
}

function gbSourceButton(disabled) {
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cell interactive source';
  btn.dataset.kind = 'source';
  btn.dataset.action = 'strike';
  btn.disabled = disabled;
  btn.setAttribute('aria-label', disabled ? '源灯（本节已完成）' : '源灯：点击或按 E 共鸣一次');
  var tile = document.createElement('span');
  tile.className = 'tile';
  var glyph = document.createElement('span');
  glyph.className = 'glyph';
  glyph.setAttribute('aria-hidden', 'true');
  glyph.textContent = '✦';
  var tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = '源灯';
  tile.append(glyph, tag);
  btn.append(tile);
  return btn;
}

function gbMirrorButton(mirror, idx, disabled) {
  var orientation = gbSession.mirrorStates[mirror.id];
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cell interactive mirror';
  btn.dataset.kind = 'mirror';
  btn.dataset.action = 'rotate';
  btn.dataset.mirrorId = mirror.id;
  btn.disabled = disabled;
  btn.setAttribute('aria-label', '日晷镜 ' + idx + '，当前朝向' + (orientation === '/' ? '斜杠' : '反斜杠') +
    (disabled ? '（本节已完成）' : '。点击或按数字键 ' + idx + ' 旋转'));
  var tile = document.createElement('span');
  tile.className = 'tile';
  var glyph = document.createElement('span');
  glyph.className = 'glyph';
  glyph.setAttribute('aria-hidden', 'true');
  glyph.textContent = orientation;
  var tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = '镜 ' + idx;
  tile.append(glyph, tag);
  btn.append(tile);
  return btn;
}

function gbLightCell(puzzle, light, litSet, expectedId) {
  var orderIdx = puzzle.requiredOrder.indexOf(light.id);
  var lit = litSet.has(light.id);
  var refused = gbUi.rejected.indexOf(light.id) !== -1;
  var stateLabel = refused ? '未接应' : (lit ? '已亮' : (light.id === expectedId ? '等待接应（下一盏）' : '未亮'));
  var badgeText = refused ? '未应' : (lit ? '已亮' : (light.id === expectedId ? '待亮' : (orderIdx === 0 ? '先' : '后')));
  var cell = document.createElement('div');
  cell.className = 'cell light' + (lit ? ' lit' : '') + (refused ? ' refused' : '');
  cell.dataset.kind = 'light';
  cell.dataset.lightId = light.id;
  cell.setAttribute('role', 'img');
  cell.setAttribute('aria-label', light.name + '，' + (orderIdx === 0 ? '先手' : '后手') + '，' + stateLabel);
  var tile = document.createElement('span');
  tile.className = 'tile';
  var glyph = document.createElement('span');
  glyph.className = 'glyph';
  glyph.setAttribute('aria-hidden', 'true');
  glyph.textContent = light.glyph;
  var tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = light.name;
  var badge = document.createElement('span');
  badge.className = 'badge';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = badgeText;
  tile.append(glyph, tag, badge);
  cell.append(tile);
  return cell;
}

function gbBuildBoard(puzzle) {
  var solved = gbSession.bridgeRaised;
  gbEls.board.replaceChildren();
  var fragment = document.createDocumentFragment();
  var mirrorsByCell = new Map();
  var lightsByCell = new Map();
  var flowers = new Set();
  var i;
  for (i = 0; i < puzzle.mirrors.length; i += 1) mirrorsByCell.set(puzzle.mirrors[i].x + ',' + puzzle.mirrors[i].y, puzzle.mirrors[i]);
  for (i = 0; i < puzzle.lights.length; i += 1) lightsByCell.set(puzzle.lights[i].x + ',' + puzzle.lights[i].y, puzzle.lights[i]);
  for (i = 0; i < puzzle.flowers.length; i += 1) flowers.add(puzzle.flowers[i][0] + ',' + puzzle.flowers[i][1]);
  var litSet = new Set(gbSession.litLights);
  var expectedId = null;
  for (i = 0; i < puzzle.requiredOrder.length; i += 1) {
    if (!litSet.has(puzzle.requiredOrder[i])) { expectedId = puzzle.requiredOrder[i]; break; }
  }
  for (var y = 0; y < puzzle.height; y += 1) {
    for (var x = 0; x < puzzle.width; x += 1) {
      var key = x + ',' + y;
      if (puzzle.source.x === x && puzzle.source.y === y) {
        fragment.append(gbSourceButton(solved));
        continue;
      }
      var mirror = mirrorsByCell.get(key);
      if (mirror) {
        fragment.append(gbMirrorButton(mirror, puzzle.mirrors.indexOf(mirror) + 1, solved));
        continue;
      }
      var light = lightsByCell.get(key);
      if (light) {
        fragment.append(gbLightCell(puzzle, light, litSet, expectedId));
        continue;
      }
      var cell = document.createElement('div');
      cell.className = 'cell ' + (flowers.has(key) ? 'flower' : 'empty');
      cell.setAttribute('aria-hidden', 'true');
      var tile = document.createElement('span');
      tile.className = 'tile';
      if (flowers.has(key)) {
        var dot = document.createElement('span');
        dot.className = 'flower-dot';
        tile.append(dot);
      }
      cell.append(tile);
      fragment.append(cell);
    }
  }
  gbEls.board.append(fragment);
}

function gbSvgElement(tag, attrs, text) {
  var node = document.createElementNS(gbSvgNs, tag);
  if (attrs) {
    for (var key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, String(attrs[key]));
    }
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

function gbRenderReflection(puzzle) {
  var svg = gbEls.reflectionSvg;
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 ' + puzzle.width + ' ' + puzzle.height);
  var preview = gbSession.preview();
  var H = puzzle.height;
  var i;
  for (i = 0; i < puzzle.flowers.length; i += 1) {
    svg.append(gbSvgElement('circle', {
      cx: puzzle.flowers[i][0] + 0.5,
      cy: H - puzzle.flowers[i][1] - 0.5,
      r: 0.055,
      class: 'gb-flower-ghost'
    }));
  }
  var litSet = new Set(gbSession.litLights);
  for (i = 0; i < puzzle.lights.length; i += 1) {
    var light = puzzle.lights[i];
    var lit = litSet.has(light.id);
    var g = gbSvgElement('g', { class: 'gb-light-ghost' + (lit ? ' lit' : '') });
    g.append(gbSvgElement('circle', { cx: light.x + 0.5, cy: H - light.y - 0.5, r: 0.25 }));
    g.append(gbSvgElement('text', { x: light.x + 0.5, y: H - light.y - 0.5 }, light.glyph));
    svg.append(g);
  }
  if (preview.path.length >= 2) {
    var points = preview.path.map(function (point) {
      return (point.x + 0.5) + ',' + (point.y - H - 0.5);
    }).join(' ');
    svg.append(gbSvgElement('polyline', { points: points, class: 'gb-path-glow' }));
    svg.append(gbSvgElement('polyline', { points: points, class: 'gb-path' }));
  }
  if (preview.stopCell) {
    var cx = preview.stopCell.x + 0.5;
    var cy = preview.stopCell.y - H - 0.5;
    if (cx >= 0 && cx <= puzzle.width && cy >= 0 && cy <= H) {
      var d = 'M ' + (cx - 0.11) + ' ' + (cy - 0.11) + ' L ' + (cx + 0.11) + ' ' + (cy + 0.11) +
        ' M ' + (cx + 0.11) + ' ' + (cy - 0.11) + ' L ' + (cx - 0.11) + ' ' + (cy + 0.11);
      svg.append(gbSvgElement('path', { d: d, class: 'gb-stop' }));
    }
  }
  svg.style.display = gbUi.reflectionHidden ? 'none' : 'block';
  gbEls.reflectionMask.hidden = !gbUi.reflectionHidden;
  gbEls.sceneMeta.textContent = gbUi.reflectionHidden ? '倒影已遮住 · 先预测再显示' : '倒影预演 · 随镜向更新';
}

function gbRenderControls(puzzle, solved) {
  gbEls.mirrorButtons.replaceChildren();
  if (puzzle.mirrors.length === 0) {
    var note = document.createElement('p');
    note.className = 'no-mirror';
    note.textContent = '本关没有日晷镜：先观察花链与灯座。';
    gbEls.mirrorButtons.append(note);
  } else {
    for (var i = 0; i < puzzle.mirrors.length; i += 1) {
      var mirror = puzzle.mirrors[i];
      var orientation = gbSession.mirrorStates[mirror.id];
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mirror-btn';
      btn.dataset.action = 'rotate';
      btn.dataset.mirrorId = mirror.id;
      btn.disabled = solved;
      btn.textContent = '旋转日晷镜 ' + (i + 1) + '（当前 ' + orientation + '） · 数字键 ' + (i + 1);
      gbEls.mirrorButtons.append(btn);
    }
  }
  gbEls.strikeBtn.disabled = solved;
  gbEls.resetBtn.disabled = solved;
  gbEls.nextBtn.hidden = !solved;
  gbEls.nextBtn.textContent = gbSession.currentIndex === gbSession.total - 1 ? '查看试玩小结 →' : '进入下一关 →';
}

function gbRenderHints(puzzle, solved) {
  gbEls.clueText.textContent = '场景线索：' + puzzle.clue;
  gbEls.hintOutput.replaceChildren();
  if (gbUi.hintLevel === 0) {
    var placeholder = document.createElement('p');
    placeholder.className = 'hint-placeholder';
    placeholder.textContent = '还没请求提示。';
    gbEls.hintOutput.append(placeholder);
  }
  if (gbUi.hintLevel >= 1) {
    var whisper = document.createElement('p');
    whisper.className = 'hint-line';
    var wLabel = document.createElement('b');
    wLabel.textContent = '低语 ';
    whisper.append(wLabel, document.createTextNode(puzzle.wardenWhisper));
    gbEls.hintOutput.append(whisper);
  }
  if (gbUi.hintLevel >= 2) {
    var explicit = document.createElement('p');
    explicit.className = 'hint-line';
    var eLabel = document.createElement('b');
    eLabel.textContent = '明确提示 ';
    explicit.append(eLabel, document.createTextNode(puzzle.explicitHint));
    gbEls.hintOutput.append(explicit);
  }
  gbEls.whisperBtn.disabled = solved || gbUi.hintLevel >= 1;
  gbEls.explicitBtn.disabled = solved || gbUi.hintLevel >= 2;
  gbEls.hideReflectionBtn.textContent = gbUi.reflectionHidden ? '显示水面倒影' : '遮住水面倒影（先预测）';
  gbEls.hideReflectionBtn.setAttribute('aria-pressed', gbUi.reflectionHidden ? 'true' : 'false');
}

function gbRenderFeedback() {
  gbEls.feedback.className = 'card feedback ' + (gbUi.feedback.kind || 'neutral');
  gbEls.feedbackText.textContent = gbUi.feedback.text || '';
}

function gbRestoreFocus(solved) {
  if (solved || !gbUi.focus) return;
  var target = null;
  if (gbUi.focus.kind === 'source') {
    target = gbEls.board.querySelector('[data-kind="source"]');
  } else if (gbUi.focus.kind === 'mirror') {
    target = gbEls.board.querySelector('[data-kind="mirror"][data-mirror-id="' + gbUi.focus.mirrorId + '"]');
  }
  if (target && !target.disabled) target.focus({ preventScroll: true });
}

function gbRender() {
  if (!gbSession) return;
  var puzzle = gbSession.currentPuzzle;
  var solved = gbSession.bridgeRaised;
  gbEls.boardColumn.style.setProperty('--cols', String(puzzle.width));
  gbEls.boardColumn.style.setProperty('--rows', String(puzzle.height));
  gbRenderNav();
  gbEls.levelTitle.textContent = '第 ' + (gbSession.currentIndex + 1) + ' / ' + gbSession.total + ' 关 · ' + puzzle.title;
  gbEls.goalText.textContent = '让月牙灯先亮，再让满月灯亮，光桥就会升起。';
  gbRenderLightOrder(puzzle);
  gbBuildBoard(puzzle);
  gbRenderReflection(puzzle);
  gbRenderControls(puzzle, solved);
  gbRenderHints(puzzle, solved);
  gbRenderFeedback();
  gbRestoreFocus(solved);
}

function gbSummaryTableRow(puzzle, stats) {
  var tr = document.createElement('tr');
  var values = [
    puzzle.title,
    stats.solved ? '完成' : '未完成',
    stats.timeMs === null ? '—' : (stats.timeMs / 1000).toFixed(1) + ' 秒',
    String(stats.rotations),
    String(stats.strikes),
    String(stats.resets),
    ['未用', '低语', '明确提示'][stats.hintLevel] || '未用'
  ];
  for (var i = 0; i < values.length; i += 1) {
    var td = document.createElement('td');
    td.textContent = values[i];
    tr.append(td);
  }
  return tr;
}

function gbBuildSummary() {
  gbEls.summaryBody.replaceChildren();
  var lines = ['镜湖回廊 · C-02 试玩灰盒记录（仅本页显示，不保存）'];
  var totalMs = Date.now() - gbUi.stats.startedAt;
  var maskLabel = gbUi.stats.reflectionMaskUsed ? '用过' : '未用';
  lines.push('总用时：' + (totalMs / 1000).toFixed(1) + ' 秒；倒影遮罩：' + maskLabel);
  for (var i = 0; i < PUZZLES.length; i += 1) {
    var puzzle = PUZZLES[i];
    var stats = gbUi.stats.levels[puzzle.id];
    gbEls.summaryBody.append(gbSummaryTableRow(puzzle, stats));
    lines.push(
      puzzle.id + ' ' + puzzle.title + '：' + (stats.solved ? '完成' : '未完成') +
      '；用时 ' + (stats.timeMs === null ? '—' : (stats.timeMs / 1000).toFixed(1) + ' 秒') +
      '；转镜 ' + stats.rotations + '；共鸣 ' + stats.strikes + '；重置 ' + stats.resets +
      '；请求提示 ' + (['未用', '低语', '明确提示'][stats.hintLevel] || '未用')
    );
  }
  gbEls.summaryTotal.textContent = '总用时 ' + (totalMs / 1000).toFixed(1) + ' 秒 · 倒影遮罩：' + maskLabel + ' · 记录仅在本页，刷新即清空。';
  gbEls.summaryText.textContent = lines.join('\n');
}

function gbShowSummary() {
  gbBuildSummary();
  gbEls.game.hidden = true;
  gbEls.intro.hidden = true;
  gbEls.summary.hidden = false;
  gbUi.focus = null;
  window.scrollTo(0, 0);
}

function gbOnClick(event) {
  var el = event.target.closest ? event.target.closest('[data-action]') : null;
  if (!el || el.disabled) return;
  var action = el.dataset.action;
  if (action === 'start' || action === 'restart') gbStartTrial();
  else if (action === 'strike') gbDoStrike();
  else if (action === 'rotate') gbDoRotate(el.dataset.mirrorId);
  else if (action === 'reset') gbDoReset();
  else if (action === 'next') gbDoNext();
  else if (action === 'whisper') gbShowWhisper();
  else if (action === 'explicit') gbShowExplicit();
  else if (action === 'toggle-reflection') gbToggleReflection();
}

function gbOnKeydown(event) {
  if (!gbSession || gbEls.game.hidden) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  var key = event.key.toLowerCase();
  if (key === 'e') {
    event.preventDefault();
    gbDoStrike();
  } else if (key === 'r') {
    event.preventDefault();
    gbDoReset();
  } else if (key === '1' || key === '2') {
    var idx = Number(key) - 1;
    var mirrors = gbSession.currentPuzzle.mirrors;
    if (mirrors[idx]) {
      event.preventDefault();
      gbDoRotate(mirrors[idx].id);
    }
  }
}

document.addEventListener('click', gbOnClick);
window.addEventListener('keydown', gbOnKeydown);
if (gbEls.startBtn) gbEls.startBtn.focus();
