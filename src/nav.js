// Shared header dropdown behavior for .nav-group (Project submenu).
// Mouse: opens on hover (CSS, hover-capable devices only).
// Click/touch/keyboard: the caret button toggles .open; Escape, outside
// click, focus leaving the group, or choosing an item closes it.
(function () {
    function setOpen(group, open) {
        group.classList.toggle('open', open);
        var caret = group.querySelector('.nav-caret');
        if (caret) caret.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    function init() {
        var groups = document.querySelectorAll('.nav-group');
        groups.forEach(function (group) {
            var caret = group.querySelector('.nav-caret');
            if (!caret) return;
            caret.addEventListener('click', function (event) {
                event.stopPropagation();
                setOpen(group, !group.classList.contains('open'));
            });
            group.querySelectorAll('.nav-sub a, .nav-sub button').forEach(function (item) {
                item.addEventListener('click', function () {
                    setOpen(group, false);
                    item.blur();
                });
            });
            group.addEventListener('keydown', function (event) {
                if (event.key === 'Escape' && group.classList.contains('open')) {
                    setOpen(group, false);
                    caret.focus();
                }
            });
            group.addEventListener('focusout', function (event) {
                if (!group.contains(event.relatedTarget)) setOpen(group, false);
            });
        });
        document.addEventListener('click', function (event) {
            groups.forEach(function (group) {
                if (!group.contains(event.target)) setOpen(group, false);
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
