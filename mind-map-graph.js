/* Horizontal tidy-tree state and layout for the Design Atlas mind map. */
((scope, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.AwardMindMapGraph = api;
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';
  const ROOT = 'overview';
  const ROOT_W = 212;
  const NODE_W = 196;
  const NODE_H = 44;
  const COL_GAP = 72;
  const ROW_STEP = 56;
  const GROUP_GAP = 16;

  class Graph {
    constructor(index) {
      this.nodes = new Map();
      this.selected = ROOT;
      this.focusMode = true; // Auto-collapse sibling branches for clean reading
      this.themes = index.roots.filter(n => n.label !== '待映射');
      this.pending = index.roots.find(n => n.label === '待映射');
      this.pendingActive = false;

      const root = this.add(
        { id: ROOT, label: index.title, count: index.stats.works, childCount: this.themes.length, kind: 'root', loaded: true, expanded: true, depth: 0 },
        null
      );
      this.themes.forEach((entry, i) => {
        this.add({ ...entry, theme: i, kind: 'branch', depth: 1 }, ROOT);
        root.children.push(entry.id);
      });
      if (this.pending) {
        this.add({ ...this.pending, theme: 6, kind: 'pending', depth: 1, childCount: 0 }, ROOT);
      }
      this.layout();
    }

    add(entry, parent) {
      const key = entry.key || entry.id;
      if (this.nodes.has(key)) return this.nodes.get(key);
      const node = {
        key,
        kind: 'branch',
        parent,
        children: [],
        cases: [],
        expanded: false,
        loaded: false,
        loading: false,
        error: '',
        next: null,
        depth: parent ? (this.nodes.get(parent)?.depth || 0) + 1 : 0,
        x: 0,
        y: 0,
        w: entry.kind === 'root' ? ROOT_W : NODE_W,
        h: NODE_H,
        ...entry,
      };
      this.nodes.set(key, node);
      return node;
    }

    select(key) {
      if (!this.nodes.has(key)) return;
      this.selected = key;
      this.pendingActive = key === this.pending?.id;
    }

    collapseSiblings(key) {
      const node = this.nodes.get(key);
      if (!node || !node.parent) return;
      const parent = this.nodes.get(node.parent);
      if (!parent) return;
      for (const siblingKey of parent.children) {
        if (siblingKey !== key) {
          const sibling = this.nodes.get(siblingKey);
          if (sibling) sibling.expanded = false;
        }
      }
    }

    toggle(key) {
      const node = this.nodes.get(key);
      if (!node) return false;
      this.select(key);
      if (node.kind === 'pending') return true;
      if (node.kind === 'root') {
        node.expanded = !node.expanded;
        this.layout();
        return node.expanded;
      }
      // Leaf node (no sub-branches): stays selected to display cases in drawer
      if (node.childCount === 0 || node.caseBranch) {
        this.layout();
        return true;
      }
      const nextExpanded = !node.expanded;
      if (nextExpanded && this.focusMode) this.collapseSiblings(key);
      node.expanded = nextExpanded;
      this.layout();
      return nextExpanded;
    }

    expandPath(key) {
      const node = this.nodes.get(key);
      if (!node) return;
      for (let cur = this.nodes.get(node.parent); cur; cur = this.nodes.get(cur.parent)) {
        if (this.focusMode && cur.parent) this.collapseSiblings(cur.key);
        cur.expanded = true;
      }
      this.layout();
    }

    showPending() {
      if (!this.pending) return null;
      this.select(this.pending.id);
      return this.nodes.get(this.pending.id);
    }

    collapseAll() {
      for (const node of this.nodes.values()) {
        node.expanded = node.kind === 'root';
      }
      this.pendingActive = false;
      this.selected = ROOT;
      this.layout();
    }

    apply(key, data) {
      const parent = this.nodes.get(key);
      if (!parent || data.id !== parent.id) throw new Error('Branch data does not match its parent');
      if (Array.isArray(data.children)) {
        for (const entry of data.children) {
          const childKey = entry.id;
          if (!parent.children.includes(childKey)) {
            this.add({ ...entry, key: childKey, kind: 'branch', theme: parent.theme, depth: parent.depth + 1 }, key);
            parent.children.push(childKey);
          }
        }
        parent.caseBranch = false;
      }
      if (Array.isArray(data.cases)) {
        const seen = new Set(parent.cases.map(c => c.id));
        for (const item of data.cases) {
          if (!seen.has(item.id)) {
            parent.cases.push(item);
            seen.add(item.id);
          }
        }
        parent.caseBranch = true;
      }
      parent.loaded = true;
      parent.error = '';
      parent.next = data.next || null;
      this.layout();
    }

    visibleChildren(node) {
      if (!node.expanded || !node.children.length) return [];
      return node.children
        .map(id => this.nodes.get(id))
        .filter(child => child && child.kind !== 'pending');
    }

    layout() {
      const root = this.nodes.get(ROOT);
      if (!root) return;
      const colLeft = depth => {
        if (depth === 0) return 0;
        return ROOT_W + COL_GAP + (depth - 1) * (NODE_W + COL_GAP);
      };

      let cursorY = 0;
      const placeSubtree = (node, depth) => {
        node.depth = depth;
        node.w = depth === 0 ? ROOT_W : NODE_W;
        node.h = NODE_H;
        node.x = colLeft(depth) + node.w / 2;
        const kids = this.visibleChildren(node);
        if (!kids.length) {
          node.y = cursorY;
          cursorY += ROW_STEP;
          return;
        }
        kids.forEach((child, idx) => {
          placeSubtree(child, depth + 1);
          if (depth === 0 && idx < kids.length - 1 && this.visibleChildren(child).length) {
            cursorY += GROUP_GAP;
          }
        });
        node.y = (kids[0].y + kids[kids.length - 1].y) / 2;
      };

      placeSubtree(root, 0);
      // Center tree vertically around y = 0
      const all = this.visible();
      const minY = Math.min(...all.map(n => n.y));
      const maxY = Math.max(...all.map(n => n.y));
      const midY = (minY + maxY) / 2;
      for (const n of all) n.y -= midY;
    }

    visible() {
      const result = [];
      const visit = key => {
        const node = this.nodes.get(key);
        if (!node || node.kind === 'pending') return;
        result.push(node);
        for (const child of this.visibleChildren(node)) visit(child.key);
      };
      visit(ROOT);
      return result;
    }

    path(key = this.selected) {
      const result = [];
      for (let node = this.nodes.get(key); node; node = this.nodes.get(node.parent)) {
        result.unshift(node);
      }
      return result;
    }

    bounds(nodes = this.visible()) {
      if (!nodes.length) return { width: 400, height: 300, x: 0, y: 0 };
      const minX = Math.min(...nodes.map(n => n.x - n.w / 2));
      const maxX = Math.max(...nodes.map(n => n.x + n.w / 2));
      const minY = Math.min(...nodes.map(n => n.y - n.h / 2));
      const maxY = Math.max(...nodes.map(n => n.y + n.h / 2));
      return {
        width: maxX - minX + 64,
        height: maxY - minY + 64,
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
      };
    }
  }

  return { Graph, ROOT };
});
