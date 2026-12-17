<script lang="ts">
	/**
	 * Confirmation modal shown when an incoming cross-origin guest hand-off finds existing
	 * state on the new address or arrives without a verified referring origin (#298).
	 */
	import {
		guestHandoffStore,
		type PendingHandoffConflict,
	} from '#lib/handoff/handoffStore.svelte.js';
	import type { ConflictDecision } from '#lib/handoff/storage.js';
	import { m } from '#lib/paraglide/messages.js';

	let {
		conflict: conflictProp,
		onresolve,
	}: {
		conflict?: PendingHandoffConflict | null;
		onresolve?: (decision: ConflictDecision) => Promise<void> | void;
	} = $props();

	const conflict = $derived(
		conflictProp !== undefined ? conflictProp : guestHandoffStore.pendingConflict,
	);

	let busy = $state(false);
	let panel = $state<HTMLDivElement | null>(null);
	let keepButton = $state<HTMLButtonElement | null>(null);

	$effect(() => {
		if (conflict) keepButton?.focus();
	});

	async function decide(decision: ConflictDecision) {
		if (busy) return;
		busy = true;
		try {
			await (onresolve ? onresolve(decision) : guestHandoffStore.resolveConflict(decision));
		} finally {
			busy = false;
		}
	}

	function onKeydown(event: KeyboardEvent) {
		if (!conflict) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			void decide('dismiss');
			return;
		}
		if (event.key !== 'Tab' || !panel) return;
		const focusable = [...panel.querySelectorAll<HTMLElement>('button:not([disabled])')];
		if (focusable.length === 0) return;
		const first = focusable[0];
		const last = focusable[focusable.length - 1];
		const active = document.activeElement;
		if (event.shiftKey && (active === first || !panel.contains(active))) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && (active === last || !panel.contains(active))) {
			event.preventDefault();
			first.focus();
		}
	}

	const title = $derived.by(() => {
		if (!conflict) return '';
		if (conflict.reason === 'different-identity') return m.handoff_dialog_title_different();
		if (conflict.reason === 'unverified-referrer') return m.handoff_dialog_title_unverified();
		return m.handoff_dialog_title_existing();
	});

	const body = $derived.by(() => {
		if (!conflict) return '';
		const incomingGames = conflict.payload.localGames.length;
		const targetGames = conflict.targetState.localGameCount;
		if (conflict.reason === 'different-identity') {
			return m.handoff_dialog_body_different({ incomingGames, targetGames });
		}
		if (conflict.reason === 'unverified-referrer') {
			return m.handoff_dialog_body_unverified({ incomingGames });
		}
		return m.handoff_dialog_body_existing({ incomingGames, targetGames });
	});
</script>

<svelte:window onkeydown={onKeydown} />

{#if conflict}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50 p-4 backdrop-blur-sm"
		role="dialog"
		aria-modal="true"
		aria-labelledby="handoff-dialog-title"
	>
		<div
			bind:this={panel}
			class="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-border bg-surface p-6 shadow-xl"
		>
			<h2 id="handoff-dialog-title" class="m-0 text-xl font-bold text-content">{title}</h2>
			<p class="m-0 text-sm text-content-muted">{body}</p>
			<div class="flex flex-col gap-2">
				<button
					bind:this={keepButton}
					type="button"
					disabled={busy}
					onclick={() => void decide('keep-target-merge-games')}
					class="min-h-11 w-full cursor-pointer rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-content transition-colors hover:bg-primary-hover focus-visible:focus-ring disabled:opacity-40"
				>
					{m.handoff_dialog_keep()}
				</button>
				<button
					type="button"
					disabled={busy}
					onclick={() => void decide('use-incoming')}
					class="min-h-11 w-full cursor-pointer rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-bold text-content transition-colors hover:bg-surface-hover focus-visible:focus-ring disabled:opacity-40"
				>
					{m.handoff_dialog_use_incoming()}
				</button>
				<button
					type="button"
					disabled={busy}
					onclick={() => void decide('dismiss')}
					class="min-h-11 w-full cursor-pointer rounded-xl border-0 bg-transparent px-4 py-2 text-sm font-semibold text-content-muted transition-colors hover:text-content focus-visible:focus-ring disabled:opacity-40"
				>
					{m.handoff_dialog_dismiss()}
				</button>
			</div>
		</div>
	</div>
{/if}
