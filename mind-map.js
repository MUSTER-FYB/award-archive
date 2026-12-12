(() => {
  'use strict';
  const host = document.getElementById('mind-map-scroll');
  if (!host) return;
  const $ = id => document.getElementById(id);
  const canvas = $('mm-canvas'), viewport = $('mm-viewport'), stage = host.querySelector('.mm-stage');
  const { Graph, ROOT } = window.AwardMindMapGraph;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)') || { matches: false };
  const colors = ['#e1392b', '#0f766e', '#2563eb', '#c26d1a', '#6d4ac4', '#be3b65', '#475569'];
  const cache = new Map(), requests = new Map(), buttons = new Map(), links = new Map(), pointers = new Map();
  let index, graph, initializing, layer, svg, zoom = 1, pan = { x: 0, y: 0 }, dragging, moved = false;
  let hoveredKey, focusedKey;

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const modalOpen = () => $('modalBackdrop')?.classList.contains('open');
  const status = text => { const elStatus = $('mm-status'); if (elStatus) elStatus.textContent = text; };

  function read(url) {
    if (!cache.has(url)) {
      cache.set(
        url,
        fetch(url, { cache: 'no-cache' })
          .then(response => {
            if (!response.ok) throw new Error('Mind map HTTP ' + response.status);
            return response.json();
          })
          .catch(error => {
            cache.delete(url);
            throw error;
          })
      );
    }
    return cache.get(url);
  }

  function applyTransform(animate = false) {
    canvas.classList.toggle('mm-smooth', animate && !reduced.matches);
    canvas.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    $('mm-scale').textContent = Math.round(zoom * 100) + '%';
  }

  function fit(nodes = graph?.visible(), animate = false) {
    if (!nodes || !nodes.length || !viewport.clientWidth || !viewport.clientHeight) return;
    const b = graph.bounds(nodes);
    const padX = 56, padY = 84;
    const fitZoom = Math.min(
      1.04,
      (viewport.clientWidth - padX) / Math.max(b.width, 1),
      (viewport.clientHeight - padY) / Math.max(b.height, 1)
    );
    zoom = Math.max(0.35, Math.min(1.08, fitZoom));
    pan = { x: -b.x * zoom, y: -b.y * zoom - 10 };
    applyTransform(animate);
  }

  function focusOnNode(node, animate = true) {
    if (!node || node.kind === 'pending') return;
    const kids = graph.visibleChildren(node);
    const group = kids.length ? [node, ...kids] : graph.path(node.key).slice(-2);
    const b = graph.bounds(group);
    const vw = viewport.clientWidth || 800;
    const vh = viewport.clientHeight || 600;
    // Gently keep zoomed readable (0.68 - 1.0) while centering the active focus area
    const targetZoom = Math.max(0.62, Math.min(1.0, (vw - 80) / Math.max(b.width + 120, 1), (vh - 110) / Math.max(b.height + 60, 1)));
    zoom = targetZoom;
    pan = { x: -b.x * zoom, y: -b.y * zoom - 12 };
    applyTransform(animate);
  }

  function changeZoom(factor, point = { x: 0, y: 0 }) {
    const next = Math.max(0.3, Math.min(2.4, zoom * factor));
    pan.x = point.x - ((point.x - pan.x) * next) / zoom;
    pan.y = point.y - ((point.y - pan.y) * next) / zoom;
    zoom = next;
    applyTransform(false);
  }

  async function init() {
    if (initializing) return initializing;
    initializing = (async () => {
      try {
        index = await read('./mind-map-data/index.json');
        graph = new Graph(index);
        layer = el('div', 'mm-layer');
        layer.dataset.root = ROOT;
        canvas.replaceChildren(layer);
        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'mm-links');
        svg.setAttribute('viewBox', '-1000 -1000 2000 2000');
        svg.setAttribute('aria-hidden', 'true');
        layer.append(svg);
        const pendingBtn = host.querySelector('[data-mm-action="pending"]');
        if (pendingBtn) {
          pendingBtn.hidden = !graph.pending;
          if (graph.pending) pendingBtn.textContent = '待映射 · ' + graph.pending.count;
        }
        render();
        fit(graph.visible(), false);
      } catch {
        initializing = undefined;
        status('导图暂时无法加载。');
        const retry = el('button', 'mm-button', '重试');
        retry.type = 'button';
        retry.addEventListener('click', init);
        $('mm-status').append(retry);
      }
    })();
    return initializing;
  }

  function highlightLineage() {
    if (!graph) return;
    const focusTarget = hoveredKey || focusedKey || (graph.pendingActive ? ROOT : graph.selected);
    const lineage = new Set();
    if (focusTarget && graph.nodes.has(focusTarget)) {
      for (const n of graph.path(focusTarget)) lineage.add(n.key);
      // Also highlight immediate visible children of active node
      const activeNode = graph.nodes.get(focusTarget);
      for (const child of graph.visibleChildren(activeNode)) lineage.add(child.key);
    }
    const dimOthers = Boolean(hoveredKey || (graph.selected !== ROOT && !graph.pendingActive));

    for (const [key, button] of buttons) {
      const inLineage = lineage.has(key);
      button.classList.toggle('mm-in-lineage', inLineage);
      button.classList.toggle('mm-dimmed', dimOthers && !inLineage);
      button.classList.toggle('mm-active-node', key === graph.selected);
    }
    for (const [key, line] of links) {
      const node = graph.nodes.get(key);
      const isLit = node && lineage.has(key) && lineage.has(node.parent);
      line.classList.toggle('mm-link-highlight', Boolean(isLit));
      line.classList.toggle('mm-link-dim', dimOthers && !isLit);
    }
  }

  function createNodeButton(node) {
    const button = el('button', 'mm-node mm-' + node.kind);
    button.type = 'button';
    button.dataset.nodeId = node.id;
    button.dataset.key = node.key;

    const accentBar = el('span', 'mm-node-dot');
    const title = el('span', 'mm-node-name', node.label);
    const meta = el('span', 'mm-node-meta');
    const count = el('span', 'mm-node-count');
    const chevron = el('span', 'mm-node-chevron', '›');
    meta.append(count, chevron);
    button.append(accentBar, title, meta);

    button.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch') return;
      hoveredKey = node.key;
      highlightLineage();
    });
    button.addEventListener('pointerleave', () => {
      if (hoveredKey === node.key) hoveredKey = undefined;
      highlightLineage();
    });
    button.addEventListener('focus', () => {
      if (button.matches(':focus-visible')) {
        focusedKey = node.key;
        highlightLineage();
      }
    });
    button.addEventListener('blur', () => {
      if (focusedKey === node.key) focusedKey = undefined;
      highlightLineage();
    });
    button.addEventListener('click', () => handleNodeClick(node.key));
    return button;
  }

  function updateNodeButton(button, node) {
    const accent = node.kind === 'root' ? colors[0] : (colors[node.theme] || colors[0]);
    button.style.setProperty('--x', node.x + 'px');
    button.style.setProperty('--y', node.y + 'px');
    button.style.setProperty('--w', node.w + 'px');
    button.style.setProperty('--mm-accent', accent);
    const isLeaf = node.kind !== 'root' && (node.childCount === 0 || node.caseBranch);
    button.classList.toggle('mm-expanded', Boolean(node.expanded && !isLeaf));
    button.classList.toggle('mm-leaf', isLeaf);
    button.classList.toggle('mm-empty', node.kind === 'branch' && !node.count);
    button.classList.toggle('mm-loading', Boolean(node.loading));
    button.setAttribute('aria-expanded', isLeaf ? 'false' : String(Boolean(node.expanded)));

    const countEl = button.querySelector('.mm-node-count');
    const chevEl = button.querySelector('.mm-node-chevron');
    countEl.textContent = node.loading ? '…' : String(node.count ?? 0);
    if (isLeaf) {
      chevEl.textContent = node.count > 0 ? '↗' : '';
      chevEl.hidden = !node.count;
    } else {
      chevEl.textContent = '›';
      chevEl.hidden = false;
    }
    button.setAttribute(
      'aria-label',
      `${node.label}，${node.count ?? 0} 件作品，${isLeaf ? '点击在右侧查看案例' : node.expanded ? '点击收起分支' : '点击展开分支'}`
    );
  }

  async function handleNodeClick(key) {
    const node = graph.nodes.get(key);
    if (!node) return;
    const isLeaf = node.kind !== 'root' && (node.childCount === 0 || node.caseBranch);
    if (isLeaf) {
      graph.select(key);
      render();
      if (!node.loaded && node.url) await loadNodeData(key, false);
      render();
      return;
    }
    const expanded = graph.toggle(key);
    render();
    if (expanded && !node.loaded && node.url) {
      await loadNodeData(key, false);
      render();
    }
    if (expanded) focusOnNode(node, true);
    else fit(graph.visible(), true);
  }

  async function loadNodeData(key, more = false) {
    const node = graph.nodes.get(key);
    if (!node || requests.has(key)) return requests.get(key);
    const url = more ? node.next : node.url;
    if (!url || (!more && node.loaded)) return;
    node.loading = true;
    node.error = '';
    render();
    const task = (async () => {
      try {
        graph.apply(key, await read(url));
      } catch {
        node.error = '加载失败，请重试';
      } finally {
        node.loading = false;
        requests.delete(key);
        render();
      }
    })();
    requests.set(key, task);
    return task;
  }

  function renderDrawer() {
    const node = graph.nodes.get(graph.selected) || graph.nodes.get(ROOT);
    const pathNodes = graph.path(node.key);
    const accent = node.kind === 'root' ? colors[0] : (colors[node.theme] || colors[0]);
    const drawer = $('mm-drawer');
    if (drawer) drawer.style.setProperty('--mm-accent', accent);

    $('mm-drawer-path').textContent = pathNodes.map((n, i) => (i === 0 ? '设计起点' : n.label)).join(' / ');
    $('mm-drawer-title').textContent = node.kind === 'root' ? '六大产品设计维度' : node.label;
    $('mm-drawer-count').textContent = (node.count ?? 0).toLocaleString('zh-CN') + ' 件作品';

    const body = $('mm-drawer-body');
    if (node.loading && !node.cases.length && !node.children.length) {
      body.replaceChildren(el('p', 'mm-drawer-empty', '正在读取节点数据…'));
      return;
    }
    if (node.error) {
      const box = el('div', 'mm-drawer-state');
      const retry = el('button', 'mm-button', '重新加载');
      retry.type = 'button';
      retry.addEventListener('click', () => loadNodeData(node.key, false));
      box.append(el('p', 'mm-drawer-empty', node.error), retry);
      body.replaceChildren(box);
      return;
    }

    // Branch / root view: quick-jump sub-branch cards
    const isLeaf = node.kind === 'pending' || node.caseBranch || (node.kind !== 'root' && node.childCount === 0);
    if (!isLeaf) {
      const kids = node.children.map(id => graph.nodes.get(id)).filter(c => c && c.kind !== 'pending');
      if (!kids.length) {
        body.replaceChildren(el('p', 'mm-drawer-empty', '点击左侧导图节点展开细分维度。'));
        return;
      }
      const list = el('div', 'mm-branch-list');
      const hint = el('p', 'mm-drawer-hint', '点击下方任意子维度，同步在左侧展开并深入：');
      for (const child of kids) {
        const item = el('button', 'mm-branch-item');
        item.type = 'button';
        item.style.setProperty('--mm-accent', colors[child.theme] || colors[0]);
        if (!child.count) item.classList.add('is-zero');
        const left = el('span', 'mm-branch-item-name', child.label);
        const right = el('span', 'mm-branch-item-count', (child.count ?? 0) + ' 件');
        item.append(left, right);
        item.addEventListener('click', () => {
          graph.expandPath(child.key);
          handleNodeClick(child.key);
        });
        list.append(item);
      }
      body.replaceChildren(hint, list);
      return;
    }

    // Leaf / pending view: visual 2-column gallery of award cases
    if (!node.cases.length) {
      body.replaceChildren(el('p', 'mm-drawer-empty', '当前维度下暂未收录直接映射的获奖作品，可切换左侧其他带数量的节点查看。'));
      return;
    }

    const grid = el('div', 'mm-case-grid');
    for (const item of node.cases) {
      const card = el('button', 'mm-case-card');
      card.type = 'button';
      const media = el('span', 'mm-case-thumb');
      if (item.thumbnail) {
        const img = new Image();
        img.src = item.thumbnail;
        img.alt = item.displayTitle || item.title;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => {
          img.remove();
          media.append(el('span', 'mm-case-placeholder', '图片待补充'));
        }, { once: true });
        media.append(img);
      } else {
        media.append(el('span', 'mm-case-placeholder', '图片待补充'));
      }
      const caption = el('span', 'mm-case-info');
      caption.append(el('span', 'mm-case-title', item.displayTitle || item.title));
      const usp = item.userScenarioPain?.[0];
      const snippet = usp?.painPoint || usp?.scenario || (item.displayTitle !== item.title ? item.title : '');
      if (snippet) caption.append(el('span', 'mm-case-sub', snippet));
      card.append(media, caption);
      card.addEventListener('click', () => {
        if (!window.awardArchive?.openCase(item.id)) status('作品详情仍在加载，请稍后重试。');
      });
      grid.append(card);
    }

    const frag = document.createDocumentFragment();
    frag.append(grid);
    if (node.next) {
      const moreBtn = el('button', 'mm-load-more', node.loading ? '正在加载更多…' : `加载更多案例（已显示 ${node.cases.length} / ${node.count}）`);
      moreBtn.type = 'button';
      moreBtn.disabled = Boolean(node.loading);
      moreBtn.addEventListener('click', () => loadNodeData(node.key, true));
      frag.append(moreBtn);
    }
    body.replaceChildren(frag);
  }

  function renderHeader(visible) {
    $('mm-title').textContent = index.title;
    const expandedCount = visible.filter(n => n.expanded && n.kind !== 'root').length;
    $('mm-meta').textContent = `${index.stats.works.toLocaleString('zh-CN')} 件作品 · ${index.stats.taxonomyNodes} 个设计维度 · 已展开 ${expandedCount} 支`;

    const crumbs = document.createDocumentFragment();
    graph.path().forEach((node, i) => {
      if (i) crumbs.append(el('span', '', '/'));
      const b = el('button', '', i === 0 ? '设计起点' : node.label);
      b.type = 'button';
      if (node.key === graph.selected) b.setAttribute('aria-current', 'location');
      b.addEventListener('click', () => {
        graph.select(node.key);
        render();
        if (node.kind === 'root') fit(graph.visible(), true);
        else focusOnNode(node, true);
      });
      crumbs.append(b);
    });
    $('mm-breadcrumb').replaceChildren(crumbs);

    const pendingBtn = host.querySelector('[data-mm-action="pending"]');
    if (pendingBtn) pendingBtn.setAttribute('aria-pressed', String(Boolean(graph.pendingActive)));
    const modeBtn = host.querySelector('[data-mm-action="mode"]');
    if (modeBtn) {
      modeBtn.setAttribute('aria-pressed', String(graph.focusMode));
      modeBtn.textContent = graph.focusMode ? '单支聚焦' : '多支并行';
    }
  }

  function render() {
    if (!graph) return;
    const visible = graph.visible();
    const keys = new Set(visible.map(n => n.key));
    renderHeader(visible);
    renderDrawer();
    status('');

    for (const [key, button] of buttons) {
      if (!keys.has(key)) {
        if (hoveredKey === key) hoveredKey = undefined;
        if (focusedKey === key) focusedKey = undefined;
        button.remove();
        buttons.delete(key);
      }
    }
    for (const [key, line] of links) {
      if (!keys.has(key)) {
        line.remove();
        links.delete(key);
      }
    }

    for (const node of visible) {
      let button = buttons.get(node.key);
      if (!button) {
        button = createNodeButton(node);
        buttons.set(node.key, button);
        layer.append(button);
        if (!reduced.matches && button.animate) {
          button.animate(
            [{ opacity: 0, transform: 'translate(-50%, -50%) translateX(-8px)' }, { opacity: 1, transform: 'translate(-50%, -50%) translateX(0)' }],
            { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
          );
        }
      }
      updateNodeButton(button, node);
      if (node.parent && keys.has(node.parent)) {
        let line = links.get(node.key);
        if (!line) {
          line = document.createElementNS(svg.namespaceURI, 'path');
          line.dataset.childKey = node.key;
          svg.append(line);
          links.set(node.key, line);
        }
        const parent = graph.nodes.get(node.parent);
        const x1 = parent.x + parent.w / 2;
        const y1 = parent.y;
        const x2 = node.x - node.w / 2;
        const y2 = node.y;
        const mx = (x1 + x2) / 2;
        line.setAttribute('d', `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`);
        line.style.stroke = colors[node.theme] || colors[0];
      }
    }
    highlightLineage();
  }

  function observeEntry() {
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        entries => {
          if (entries.some(e => e.isIntersecting)) {
            init();
            observer.disconnect();
          }
        },
        { rootMargin: '420px' }
      );
      observer.observe(host);
    } else {
      init();
    }
  }
  if (window.awardArchive?.ready) observeEntry();
  else window.addEventListener('archive:ready', observeEntry, { once: true });

  host.addEventListener('click', async event => {
    const control = event.target.closest('[data-mm-action]');
    const action = control?.dataset.mmAction;
    if (!action) return;
    if (action === 'exit') {
      window.scrollTo({ top: 0, behavior: reduced.matches ? 'instant' : 'smooth' });
    } else if (action === 'in') {
      changeZoom(1.2);
    } else if (action === 'out') {
      changeZoom(1 / 1.2);
    } else if (action === 'fit' && graph) {
      fit(graph.visible(), true);
    } else if (action === 'mode' && graph) {
      graph.focusMode = !graph.focusMode;
      render();
    } else if (action === 'reset' && graph) {
      graph.collapseAll();
      render();
      fit(graph.visible(), true);
    } else if (action === 'pending' && graph) {
      const node = graph.showPending();
      render();
      if (node && !node.loaded) await loadNodeData(node.key, false);
    }
  });

  // Smooth Ctrl/Cmd + wheel zoom without hijacking normal page scroll
  viewport.addEventListener(
    'wheel',
    event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      changeZoom(Math.exp(-event.deltaY * 0.0035), {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      });
    },
    { passive: false }
  );

  // Drag to pan
  viewport.addEventListener('pointerdown', event => {
    if (event.target.closest('.mm-zoom') || event.button > 0) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    dragging = { x: event.clientX, y: event.clientY, start: { ...pan } };
    moved = false;
    viewport.classList.add('mm-dragging');
  });

  viewport.addEventListener('pointermove', event => {
    if (!dragging || !pointers.has(event.pointerId)) return;
    const dx = event.clientX - dragging.x;
    const dy = event.clientY - dragging.y;
    if (Math.hypot(dx, dy) > 5) {
      moved = true;
      viewport.setPointerCapture(event.pointerId);
    }
    if (moved) {
      pan = { x: dragging.start.x + dx, y: dragging.start.y + dy };
      applyTransform(false);
    }
  });

  const endPointer = event => {
    pointers.delete(event.pointerId);
    if (!pointers.size) {
      dragging = undefined;
      viewport.classList.remove('mm-dragging');
    }
  };
  viewport.addEventListener('pointerup', endPointer);
  viewport.addEventListener('pointercancel', endPointer);
  viewport.addEventListener(
    'click',
    event => {
      if (moved) {
        event.preventDefault();
        event.stopPropagation();
        moved = false;
      }
    },
    true
  );

  viewport.addEventListener('keydown', event => {
    if (modalOpen()) return;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      changeZoom(1.2);
    } else if (event.key === '-') {
      event.preventDefault();
      changeZoom(1 / 1.2);
    } else if (event.key === '0' && graph) {
      event.preventDefault();
      fit(graph.visible(), true);
    } else if (event.key === 'Escape' && graph) {
      const node = graph.nodes.get(graph.selected);
      if (node && node.parent) {
        const parent = graph.nodes.get(node.parent);
        if (node.expanded && node.kind !== 'root') node.expanded = false;
        else if (parent) {
          graph.select(parent.key);
          if (parent.kind !== 'root') parent.expanded = false;
        }
        graph.layout();
        render();
        fit(graph.visible(), true);
      }
    } else if (event.key.startsWith('Arrow') && event.target === viewport) {
      event.preventDefault();
      pan.x += event.key === 'ArrowLeft' ? 48 : event.key === 'ArrowRight' ? -48 : 0;
      pan.y += event.key === 'ArrowUp' ? 48 : event.key === 'ArrowDown' ? -48 : 0;
      applyTransform(false);
    }
  });

  window.addEventListener('resize', () => {
    if (graph) fit(graph.visible(), false);
  });
})();
