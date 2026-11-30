// Live stream panel. Deltas are appended into per-request blocks as they
// arrive; rebuilding the panel per delta was O(chunks²) and made long streams
// stutter.
import { el } from './dom.js';
import { state } from './state.js';
import { MAX_STREAM_GROUPS } from './state.js';
import { fmtTokens } from './format.js';

export function resetStream() {
  state.streamGroups = [];
  el.streamOutput.innerHTML = '<div class="empty-state" style="height:200px"><div class="icon">&#9678;</div><div>Waiting for stream</div><div style="font-size:10px">Send a request with stream=true</div></div>';
  updateStreamCount();
}

export function updateStreamCount() {
  const count = state.streamGroups.length;
  el.streamCount.textContent = count === 1 ? '1 stream' : count + ' streams';
}

function createStreamGroup(frame) {
  const group = { id: frame.id, label: frame.label, route: frame.route, textRun: null, toolRun: null };

  group.element = document.createElement('div');
  group.element.className = 'stream-entry';

  const header = document.createElement('div');
  header.className = 'entry-header';
  const label = document.createElement('span');
  label.textContent = '[' + (frame.label || frame.route) + ']';
  group.usageElement = document.createElement('span');
  group.usageElement.style.color = 'var(--success)';
  header.append(label, group.usageElement);

  group.body = document.createElement('div');
  group.element.append(header, group.body);
  return group;
}

function openTextRun(group, className) {
  if (group.textRun && group.textRun.className === className) return group.textRun;
  const container = document.createElement('div');
  container.className = className;
  const node = document.createTextNode('');
  container.appendChild(node);
  group.body.appendChild(container);
  group.textRun = { className, node };
  group.toolRun = null;
  return group.textRun;
}

function openToolRun(group, name, id) {
  const container = document.createElement('div');
  container.className = 'entry-tool';
  const title = document.createElement('div');
  title.className = 'tool-name';
  title.textContent = '⚙ ' + (name || 'tool') + (id ? ' (' + id + ')' : '');
  const args = document.createElement('div');
  args.className = 'tool-args';
  const node = document.createTextNode('');
  args.appendChild(node);
  container.append(title, args);
  group.body.appendChild(container);
  group.toolRun = { node };
  group.textRun = null;
}

function appendStreamLine(group, text, className) {
  const line = document.createElement('div');
  line.className = className;
  line.textContent = text;
  group.body.appendChild(line);
  group.textRun = null;
  group.toolRun = null;
}

function appendStreamChunk(group, chunk) {
  switch (chunk.type) {
    case 'text':
      openTextRun(group, 'entry-text').node.appendData(chunk.content || '');
      break;
    case 'thinking':
      openTextRun(group, 'entry-text entry-thinking').node.appendData(chunk.content || '');
      break;
    case 'tool_start':
      openToolRun(group, chunk.name, chunk.id);
      break;
    case 'tool_args':
      if (!group.toolRun) openToolRun(group, null, null);
      group.toolRun.node.appendData(chunk.content || '');
      break;
    case 'item_added':
      if (chunk.item && chunk.item.type === 'function_call') {
        openToolRun(group, chunk.item.name, chunk.item.call_id);
      } else {
        appendStreamLine(group, '[' + ((chunk.item && chunk.item.type) || 'item') + ']', 'entry-text entry-note');
      }
      break;
    case 'item_done':
    case 'done':
      group.textRun = null;
      group.toolRun = null;
      break;
    case 'usage':
      group.usageElement.textContent = 'Tokens: ' + fmtTokens(chunk.usage);
      break;
    case 'error':
      appendStreamLine(group, chunk.error || 'error', 'entry-text entry-error');
      break;
  }
}

export function appendStreamFrame(frame) {
  let group = state.streamGroups.find(entry => entry.id === frame.id);
  if (!group) {
    const emptyState = el.streamOutput.querySelector('.empty-state');
    if (emptyState) emptyState.remove();
    group = createStreamGroup(frame);
    state.streamGroups.push(group);
    el.streamOutput.appendChild(group.element);
    while (state.streamGroups.length > MAX_STREAM_GROUPS) {
      state.streamGroups.shift().element.remove();
    }
    updateStreamCount();
  }

  for (const chunk of frame.chunks || []) appendStreamChunk(group, chunk);

  if (state.streamAutoScroll) el.streamOutput.scrollTop = el.streamOutput.scrollHeight;
}
