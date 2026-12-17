import { hydrate, mount } from 'svelte';
import RulesApp from './RulesApp.svelte';

const target = document.getElementById('app');
if (target) {
	if (target.hasChildNodes()) hydrate(RulesApp, { target });
	else mount(RulesApp, { target });
}
