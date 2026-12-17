import { hydrate, mount } from 'svelte';
import HomeApp from './HomeApp.svelte';

const target = document.getElementById('app');
if (target) {
	if (target.hasChildNodes()) hydrate(HomeApp, { target });
	else mount(HomeApp, { target });
}
