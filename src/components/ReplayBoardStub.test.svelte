<!--
	Stand-in for the chessboard in `ReplayView.test.ts`. The real board draws on a canvas-like
	tree jsdom cannot lay out; the replay view only hands it a position and a side, so the stub
	shows those two as attributes for the test to read.
-->
<script lang="ts">
	let { fen, orientation }: { fen: string; orientation: string } = $props();
</script>

<div data-testid="board" data-fen={fen} data-orientation={orientation}></div>
