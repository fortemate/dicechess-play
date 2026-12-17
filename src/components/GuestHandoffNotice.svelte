<script lang="ts">
	/**
	 * Banner informing a returning guest when an oversized local history exceeded the
	 * URL-fragment budget and older local records were left on the previous origin (#298).
	 */
	import { guestHandoffStore } from '#lib/handoff/handoffStore.svelte.js';
	import { m } from '#lib/paraglide/messages.js';

	const notice = $derived(guestHandoffStore.notice);
</script>

{#if notice}
	<aside
		role="status"
		class="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border-strong bg-surface px-4 py-3 text-sm"
	>
		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<p class="m-0 font-bold text-content">{m.handoff_notice_title()}</p>
			<p class="m-0 text-content-muted">
				{m.handoff_notice_body({ carried: notice.carried, omitted: notice.omitted })}
			</p>
			{#if notice.pendingOmitted > 0}
				<p class="m-0 text-xs font-semibold text-danger">
					{m.handoff_notice_pending_note({ pending: notice.pendingOmitted })}
				</p>
			{/if}
		</div>
		<button
			type="button"
			onclick={() => guestHandoffStore.dismissNotice()}
			class="min-h-9 cursor-pointer rounded-control border border-border-strong bg-transparent px-3 text-xs font-bold text-content hover:bg-surface-hover focus-visible:focus-ring"
		>
			{m.handoff_notice_dismiss()}
		</button>
	</aside>
{/if}
