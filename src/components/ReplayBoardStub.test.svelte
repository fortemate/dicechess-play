<!--
	Stand-in for the chessboard in `ReplayView.test.ts`. The real board draws on a canvas-like
	tree jsdom cannot lay out. The stub exposes the position, side and highlighted squares.
-->
<script lang="ts">
	let { fen, orientation, lastMove }: { fen: string; orientation: string; lastMove?: string[] } =
		$props();
</script>

<div
	data-testid="board"
	data-fen={fen}
	data-orientation={orientation}
	data-last-move={lastMove?.join(' ')}
></div>
