import { hydrate, mount } from 'svelte';
import LicensesApp from './LicensesApp.svelte';

const target = document.getElementById('app');
if (target) {
	if (target.hasChildNodes()) hydrate(LicensesApp, { target });
	else mount(LicensesApp, { target });
}
