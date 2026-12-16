import { getPiece } from '../engine/board';
import type { Board, Color, Piece, PieceType, Position } from '../engine/types';

const SYMBOLS: Record<Color, Record<PieceType, string>> = {
    w: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
    b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

export function renderBoard(
    board: Board, 
    container: HTMLElement, 
    onSquareClick: (pos: Position) => void,
    selected: Position | null,
    targets: Position[],
    lastMove: { from: Position; to: Position} | null,
    checkSquare: Position | null = null,
    flipped = false,
    arrow: { from: Position; to: Position } | null = null,
): void {
    container.innerHTML = '';

    const boardE1 = document.createElement('div');
    boardE1.className = 'board';

    for (let r = 0; r < 8; r++){
        for (let c = 0; c < 8; c++) {
            const row = flipped ? 7 - r : r;
            const col = flipped ? 7 - c : c;
            const square = document.createElement('div');
            square.className = 'square';
            const piece = getPiece(board, {row, col});
            if (piece) {
                square.textContent = SYMBOLS[piece.color][piece.type] + '\uFE0E';
                square.dataset.color = piece.color;
            }
            if (c === 0) {
                    const rankLabel = document.createElement('span');
                    rankLabel.textContent = String(8 - row);
                    rankLabel.className = 'rank-label';
                    square.appendChild(rankLabel);
                }

            if (r === 7) {
                    const fileLabel = document.createElement('span');
                    fileLabel.textContent = 'abcdefgh'[col];
                    fileLabel.className = 'file-label';
                    square.appendChild(fileLabel);
                }
                
            if (selected && selected.row === row && selected.col === col) {
                square.classList.add('selected');
            }
            if (targets.some(t => t.row === row && t.col === col)){
                square.classList.add('target')
            }
            if (
                lastMove && 
                ((lastMove.from.row === row && lastMove.from.col === col) || 
                (lastMove.to.row === row && lastMove.to.col === col))
            ) {
                square.classList.add('last-move');
            }
            if (checkSquare && checkSquare.row === row && checkSquare.col === col) {
                square.classList.add('in-check');
            }
            square.dataset.row = String(row);
            square.dataset.col = String(col);
            square.addEventListener('click', () => onSquareClick({ row, col }));
            const isLight = (row + col) % 2 === 0;
            square.classList.add(isLight ? 'light' : 'dark')
            boardE1.appendChild(square);
        }
    }
    if (arrow !== null) boardE1.appendChild(createArrow(arrow.from, arrow.to, flipped));
    container.appendChild(boardE1);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Arrow overlay in 8x8 square units, so it scales with the board.
function createArrow(from: Position, to: Position, flipped: boolean): SVGSVGElement {
    const center = (p: Position) => ({ x: (flipped ? 7 - p.col : p.col) + 0.5, y: (flipped ? 7 - p.row : p.row) + 0.5 });
    const a = center(from);
    const b = center(to);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const head = 0.45;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'board-arrow');
    svg.setAttribute('viewBox', '0 0 8 8');
    const shaft = document.createElementNS(SVG_NS, 'line');
    shaft.setAttribute('x1', String(a.x));
    shaft.setAttribute('y1', String(a.y));
    shaft.setAttribute('x2', String(b.x - ux * head * 0.8));
    shaft.setAttribute('y2', String(b.y - uy * head * 0.8));
    const tip = document.createElementNS(SVG_NS, 'polygon');
    const bx = b.x - ux * head;
    const by = b.y - uy * head;
    tip.setAttribute('points', `${b.x},${b.y} ${bx - uy * head * 0.7},${by + ux * head * 0.7} ${bx + uy * head * 0.7},${by - ux * head * 0.7}`);
    svg.append(shaft, tip);
    return svg;
}

export function renderPromotion(
    container: HTMLElement,
    color: Color,
    onChoose: (type: PieceType) => void,
): void {
    container.innerHTML = '';
    const choices : PieceType[] = ['q', 'r', 'b', 'n'];

    for (const type of choices){
        const button = document.createElement('button');
        button.textContent = SYMBOLS[color][type] + '\uFE0E';
        button.dataset.color = color;
        button.addEventListener('click', () => onChoose(type));
        container.appendChild(button);
    }
}

export function renderCaptured(
    container: HTMLElement,
    pieces: Piece[],
): void {
    container.innerHTML = '';
    for (const p of pieces) {
        const span = document.createElement('span');
        span.textContent = SYMBOLS[p.color][p.type] + '\uFE0E';
        span.dataset.color = p.color;
        container.appendChild(span);
    }
}

export function renderMoves(
    container: HTMLElement, 
    moves: string[],
    startNumber = 1,
    startsWithBlack = false
): void {
    container.innerHTML = '';
    const list = startsWithBlack ? ['', ...moves] : moves;
    for (let i = 0; i < list.length; i+= 2) {
        const line = document.createElement('div');
        const number = i / 2 + startNumber;
        line.textContent = i === 0 && startsWithBlack
            ? `${number}... ${list[1] ?? ''}`
            : `${number}. ${list[i]} ${list[i + 1] ?? ''}`;
        container.appendChild(line);
    }
}
export function animateMoves(
    container: HTMLElement,
    slides: { from: Position; to: Position }[],
    duration = 200,
): void {
    const find = (p: Position) => container.querySelector<HTMLElement>(
        `.square[data-row="${p.row}"][data-col="${p.col}"]`);
    for (const { from, to } of slides) {
        const src = find(from);
        const dst = find(to);
        const glyph = dst?.firstChild?.textContent;
        if (!src || !dst || !glyph) continue;
        const a = src.getBoundingClientRect();
        const b = dst.getBoundingClientRect();
        const ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.textContent = glyph;
        ghost.dataset.color = dst.dataset.color ?? '';
        ghost.style.width = `${b.width}px`;
        ghost.style.height = `${b.height}px`;
        ghost.style.transform = `translate(${b.left}px, ${b.top}px)`;
        document.body.appendChild(ghost);
        dst.classList.add('dragging');
        const anim = ghost.animate([
            { transform: `translate(${a.left}px, ${a.top}px)` },
            { transform: `translate(${b.left}px, ${b.top}px)` },
        ], { duration, easing: 'ease-out' });
        const done = () => {
            ghost.remove();
            dst.classList.remove('dragging');
        };
        anim.onfinish = done;
        anim.oncancel = done;
    }
}