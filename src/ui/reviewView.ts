import { QUALITY_INFO, formatScore } from '../engine/review';
import type { MoveReview, SideSummary } from '../engine/review';
import { MATE_SCORE } from '../engine/ai';
import type { PositionAnalysis } from '../engine/ai';
import type { Color } from '../engine/types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const GRAPH_CAP_CP = 600;

// Move list for review mode: each move is a button annotated with its quality; `current` is the position index (moves played).
export function renderReviewMoves(
    container: HTMLElement,
    moves: string[],
    reviews: (MoveReview | null)[],
    current: number,
    onSelect: (index: number) => void,
    startNumber = 1,
    startsWithBlack = false,
    scrollToCurrent = true,
): void {
    const scrollTop = container.scrollTop;
    container.innerHTML = '';
    const list: (number | null)[] = moves.map((_, i) => i);
    if (startsWithBlack) list.unshift(null);
    for (let i = 0; i < list.length; i += 2) {
        const line = document.createElement('div');
        const number = i / 2 + startNumber;
        line.append(startsWithBlack && i === 0 ? `${number}... ` : `${number}. `);
        for (const idx of [list[i], list[i + 1]]) {
            if (idx === null || idx === undefined) continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'review-move';
            const review = reviews[idx];
            if (review) button.classList.add(`q-${review.quality}`);
            if (idx + 1 === current) button.classList.add('current');
            const symbol = review ? QUALITY_INFO[review.quality].symbol : '';
            button.textContent = moves[idx] + symbol;
            if (review) button.title = QUALITY_INFO[review.quality].label;
            button.addEventListener('click', () => onSelect(idx + 1));
            line.append(button, ' ');
        }
        container.appendChild(line);
    }
    container.scrollTop = scrollTop;
    const current_ = container.querySelector<HTMLElement>('.current');
    // Scroll only the move list itself (never the page), and only when the selection changed.
    if (scrollToCurrent && current_ !== null) {
        const top = current_.offsetTop - container.offsetTop;
        if (top < container.scrollTop) container.scrollTop = top;
        else if (top + current_.offsetHeight > container.scrollTop + container.clientHeight) container.scrollTop = top + current_.offsetHeight - container.clientHeight;
    }
}

// White's share of the bar (0..1), squashed so +-GRAPH_CAP_CP is nearly full.
function whiteShare(score: number): number {
    return 0.5 + 0.5 * Math.tanh(score / 400);
}

export function renderEvalBar(fill: HTMLElement, label: HTMLElement, analysis: PositionAnalysis | null): void {
    if (analysis === null) {
        fill.style.height = '50%';
        label.textContent = '?';
        return;
    }
    fill.style.height = `${(whiteShare(analysis.score) * 100).toFixed(1)}%`;
    label.textContent = formatScore(analysis.score);
}

// Evaluation over the whole game (white-perspective); click to jump to a position.
export function renderEvalGraph(
    svg: SVGSVGElement,
    analyses: (PositionAnalysis | null)[],
    current: number,
    onSelect: (index: number) => void,
): void {
    const W = 240;
    const H = 60;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.replaceChildren();
    const n = analyses.length;
    const x = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * W);
    const y = (score: number) => H / 2 - (Math.max(-GRAPH_CAP_CP, Math.min(GRAPH_CAP_CP, score)) / GRAPH_CAP_CP) * (H / 2 - 2);
    const mid = document.createElementNS(SVG_NS, 'line');
    mid.setAttribute('x1', '0');
    mid.setAttribute('x2', String(W));
    mid.setAttribute('y1', String(H / 2));
    mid.setAttribute('y2', String(H / 2));
    mid.setAttribute('class', 'graph-mid');
    svg.appendChild(mid);
    const points: string[] = [];
    analyses.forEach((a, i) => {
        if (a !== null) points.push(`${x(i).toFixed(1)},${y(Math.abs(a.score) >= MATE_SCORE - 1000 ? Math.sign(a.score) * GRAPH_CAP_CP : a.score).toFixed(1)}`);
    });
    if (points.length > 1) {
        const area = document.createElementNS(SVG_NS, 'polygon');
        const first = points[0].split(',')[0];
        const last = points[points.length - 1].split(',')[0];
        area.setAttribute('points', `${first},${H / 2} ${points.join(' ')} ${last},${H / 2}`);
        area.setAttribute('class', 'graph-area');
        const line = document.createElementNS(SVG_NS, 'polyline');
        line.setAttribute('points', points.join(' '));
        line.setAttribute('class', 'graph-line');
        svg.append(area, line);
    }
    const cursor = document.createElementNS(SVG_NS, 'line');
    cursor.setAttribute('x1', String(x(current)));
    cursor.setAttribute('x2', String(x(current)));
    cursor.setAttribute('y1', '0');
    cursor.setAttribute('y2', String(H));
    cursor.setAttribute('class', 'graph-cursor');
    svg.appendChild(cursor);
    svg.onclick = e => {
        const rect = svg.getBoundingClientRect();
        if (rect.width === 0 || n <= 1) return;
        onSelect(Math.round(((e.clientX - rect.left) / rect.width) * (n - 1)));
    };
}

export function renderSummary(container: HTMLElement, summary: Record<Color, SideSummary> | null): void {
    container.innerHTML = '';
    if (summary === null) return;
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const text of ['', 'White', 'Black']) head.insertCell().textContent = text;
    const rows: [string, (s: SideSummary) => string][] = [
        ['Brilliant (!!)', s => String(s.brilliant)],
        ['Best', s => String(s.best)],
        ['Good', s => String(s.good)],
        ['Inaccuracies', s => String(s.inaccuracy)],
        ['Mistakes', s => String(s.mistake)],
        ['Blunders', s => String(s.blunder)],
        ['Avg. loss', s => `${Math.round(s.averageLoss)} cp`],
    ];
    const body = table.createTBody();
    for (const [label, get] of rows) {
        const row = body.insertRow();
        row.insertCell().textContent = label;
        row.insertCell().textContent = get(summary.w);
        row.insertCell().textContent = get(summary.b);
    }
    const note = document.createElement('small');
    note.textContent = 'Engine-relative estimates from a short search, not official accuracy ratings.';
    container.append(table, note);
}
