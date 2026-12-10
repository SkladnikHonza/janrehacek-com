// Sdílení nabídky a video, které se načte až po kliknutí (NÁVRH).
(function () {
    document.querySelectorAll('.sdileni').forEach(function (box) {
        var url = box.dataset.url;
        var nativni = box.querySelector('.sdileni-nativni');
        // Na telefonu nabídne systémové „Sdílet“ (Messenger, SMS, cokoli má člověk).
        if (navigator.share && nativni) {
            nativni.hidden = false;
            nativni.addEventListener('click', function () {
                navigator.share({ title: box.dataset.titulek, url: url }).catch(function () {});
            });
        }
        var kop = box.querySelector('.sdileni-kopirovat');
        if (kop) kop.addEventListener('click', function () {
            var hotovo = function () {
                var jazyk = document.documentElement.getAttribute('lang') || 'cs';
                var t = (window.translations && window.translations[jazyk]) || {};
                var puvodni = kop.textContent;
                kop.textContent = t['rz.share.copied'] || 'Zkopírováno ✓';
                setTimeout(function () { kop.textContent = puvodni; }, 2000);
            };
            if (navigator.clipboard) navigator.clipboard.writeText(url).then(hotovo, function () { prompt('Odkaz:', url); });
            else prompt('Odkaz:', url);
        });
    });
    document.querySelectorAll('.video-ram[data-youtube]').forEach(function (btn) {
        btn.addEventListener('click', function () {
            var f = document.createElement('iframe');
            f.src = 'https://www.youtube-nocookie.com/embed/' + btn.dataset.youtube + '?autoplay=1&rel=0';
            f.title = 'Video prohlídka';
            f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
            f.allowFullscreen = true;
            f.className = 'video-ram';
            btn.replaceWith(f);
        });
    });
})();
