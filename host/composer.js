// Keep the workbench's original option controls, so their values, shortcuts and updates stay native.
(() => {
    const selector = '.interactive-input-part';
    const attached = new Map();
    let scheduled = false;
    let open;
    let serial = 0;

    function close(restoreFocus = false) {
        if (!open) return;
        const {button, panel} = open;
        open = undefined;
        panel.removeAttribute('data-open');
        button.setAttribute('aria-expanded', 'false');
        if (restoreFocus && button.isConnected) button.focus();
    }

    function position() {
        if (!open) return;
        const {button, panel} = open;
        const box = button.getBoundingClientRect();
        const width = Math.min(288, window.innerWidth - 24);
        panel.style.width = width + 'px';
        // Electron's workbench can establish a translated containing block for fixed elements.
        panel.style.left = '0';
        panel.style.top = '0';
        const origin = panel.getBoundingClientRect();
        const left = Math.max(12, Math.min(box.right - origin.width, window.innerWidth - origin.width - 12));
        panel.style.left = (left - origin.left) + 'px';
        panel.style.top = (Math.max(8, box.top - origin.height - 8) - origin.top) + 'px';
    }

    function detach(input, entry) {
        if (entry === open) close();
        entry.button.remove();
        entry.panel.classList.remove('fhcode-options', 'action-widget');
        entry.panel.removeAttribute('aria-label');
        entry.panel.removeAttribute('role');
        for (const key of ['width', 'top', 'left']) entry.panel.style.removeProperty(key);
        input.classList.remove('fhcode-composer');
        attached.delete(input);
    }

    function scan() {
        scheduled = false;
        for (const [input, entry] of attached) {
            if (!input.isConnected || !entry.button.isConnected || !entry.panel.isConnected) detach(input, entry);
        }
        for (const input of document.querySelectorAll(selector)) {
            const panel = input.querySelector('.chat-secondary-generic-chips');
            const toolbar = input.querySelector('.chat-input-toolbars');
            const entry = attached.get(input);
            const ownsPanel = panel?.querySelector('.agent-host-chat-input-picker-host-progress_updates');
            if (!toolbar || !ownsPanel) {
                if (entry) detach(input, entry);
                continue;
            }
            for (const slot of panel.children) {
                const control = slot.querySelector('[role=button]');
                const label = control?.getAttribute('aria-label');
                if (label) control.dataset.fhcodeLabel = label.split(/[:：]/)[0];
            }
            if (entry?.panel === panel) continue;
            if (entry) detach(input, entry);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'fhcode-settings';
            button.setAttribute('aria-label', 'FreeHands の設定');
            button.title = 'FreeHands の設定';
            button.setAttribute('aria-expanded', 'false');
            panel.id ||= 'fhcode-settings-' + (++serial);
            button.setAttribute('aria-controls', panel.id);
            const icon = document.createElement('span');
            icon.className = 'codicon codicon-settings-gear';
            icon.setAttribute('aria-hidden', 'true');
            button.append(icon, Object.assign(document.createElement('span'), {textContent:'設定'}));
            toolbar.insertBefore(button, toolbar.querySelector(':scope > .chat-execute-toolbar'));
            input.classList.add('fhcode-composer');
            panel.classList.add('fhcode-options', 'action-widget');
            panel.setAttribute('role','group');
            panel.setAttribute('aria-label','FreeHands の設定');
            const state = {button,panel};
            attached.set(input,state);
            button.onclick = () => {
                if (open === state) { close(true); return; }
                close();
                open = state;
                panel.dataset.open = '';
                button.setAttribute('aria-expanded','true');
                position();
                panel.querySelector('[role=button]')?.focus();
            };
        }
    }

    document.addEventListener('keydown', e => {
        if (!open || e.key !== 'Escape' || e.defaultPrevented) return;
        if (document.querySelector('.action-widget:not([aria-hidden=true]) [role=listbox]')) return;
        close(true);
    });
    document.addEventListener('pointerdown', e => {
        if (open && !open.panel.contains(e.target) && !open.button.contains(e.target) &&
            !e.target.closest('.action-widget,.context-view,.quick-input-widget')) close();
    }, true);
    window.addEventListener('resize', position);
    new MutationObserver(() => {
        if (!scheduled) { scheduled = true; requestAnimationFrame(scan); }
    }).observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['aria-label']});
    scan();
})();
