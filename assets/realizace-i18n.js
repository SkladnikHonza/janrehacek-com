/* Překlady pro Realizace, sdílení, video a podobné nabídky (NÁVRH).
   Čeština je přímo v HTML. Samotné příběhy realizací se zatím nepřekládají —
   přeloží se, až budou doplněné. Stejný princip jako listings-i18n.js. */
(function () {
var data = {
  sk: {
    "rz.eyebrow": "Realizácie", "rz.h1": "Čo už máme <em>za sebou.</em>",
    "rz.lead": "Byty a domy, ktoré sme predali alebo prenajali. Pri každej nájdete, v akom stave nehnuteľnosť bola, čo sme s ňou urobili a ako to dopadlo.",
    "rz.stat.count": "predaných nehnuteľností", "rz.stat.area": "v odovzdaných bytoch a domoch", "rz.stat.time": "priemerne od ponuky po podpis",
    "rz.sold": "Predané", "rz.rented": "Prenajaté", "rz.card.link": "Celý príbeh →",
    "rz.cta.eyebrow": "Máte podobnú nehnuteľnosť?", "rz.cta.title": "Poviem vám, koľko za ňu dostanete a&nbsp;ako rýchlo.",
    "rz.cta.text": "Odhad ceny je zadarmo a nezáväzný. Ozvem sa zvyčajne do 24 hodín.", "rz.cta.invest": "Aktuálne investície",
    "rz.how": "Ako to prebehlo", "rz.step.start": "Východiskový stav", "rz.step.work": "Čo sme urobili", "rz.step.result": "Výsledok",
    "rz.before": "Pred", "rz.after": "Po", "rz.back": "← Všetky realizácie",
    "rz.share.label": "Poslať ďalej:", "rz.share.native": "Zdieľať", "rz.share.email": "E-mail", "rz.share.copy": "Kopírovať odkaz", "rz.share.copied": "Skopírované ✓",
    "rz.video.title": "Video prehliadka", "rz.video.desc": "Prejdite si nehnuteľnosť, akoby ste boli na prehliadke.",
    "rz.similar.open": "Mohlo by vás zaujímať", "rz.similar.closed": "Aktuálne v ponuke", "rz.divider.link": "Všetky realizácie →"
  },
  en: {
    "rz.eyebrow": "Our work", "rz.h1": "What we have <em>already done.</em>",
    "rz.lead": "Flats and houses we have sold or let. For each one you can see what state the property was in, what we did with it and how it turned out.",
    "rz.stat.count": "properties sold", "rz.stat.area": "in flats and houses handed over", "rz.stat.time": "on average from listing to signing",
    "rz.sold": "Sold", "rz.rented": "Let", "rz.card.link": "Full story →",
    "rz.cta.eyebrow": "Do you own a similar property?", "rz.cta.title": "I’ll tell you how much you can get for it and&nbsp;how fast.",
    "rz.cta.text": "The valuation is free and non-binding. I usually reply within 24 hours.", "rz.cta.invest": "Current investments",
    "rz.how": "How it went", "rz.step.start": "Starting point", "rz.step.work": "What we did", "rz.step.result": "Result",
    "rz.before": "Before", "rz.after": "After", "rz.back": "← All projects",
    "rz.share.label": "Share:", "rz.share.native": "Share", "rz.share.email": "E-mail", "rz.share.copy": "Copy link", "rz.share.copied": "Copied ✓",
    "rz.video.title": "Video tour", "rz.video.desc": "Walk through the property as if you were at a viewing.",
    "rz.similar.open": "You might also like", "rz.similar.closed": "Currently available", "rz.divider.link": "All projects →"
  },
  de: {
    "rz.eyebrow": "Referenzobjekte", "rz.h1": "Was wir <em>schon geschafft haben.</em>",
    "rz.lead": "Wohnungen und Häuser, die wir verkauft oder vermietet haben. Bei jedem sehen Sie, in welchem Zustand die Immobilie war, was wir gemacht haben und wie es ausging.",
    "rz.stat.count": "verkaufte Immobilien", "rz.stat.area": "in übergebenen Wohnungen und Häusern", "rz.stat.time": "im Schnitt vom Angebot bis zur Unterschrift",
    "rz.sold": "Verkauft", "rz.rented": "Vermietet", "rz.card.link": "Ganze Geschichte →",
    "rz.cta.eyebrow": "Haben Sie eine ähnliche Immobilie?", "rz.cta.title": "Ich sage Ihnen, wie viel Sie dafür bekommen und&nbsp;wie schnell.",
    "rz.cta.text": "Die Preisschätzung ist kostenlos und unverbindlich. Ich melde mich in der Regel innerhalb von 24 Stunden.", "rz.cta.invest": "Aktuelle Investitionen",
    "rz.how": "So lief es ab", "rz.step.start": "Ausgangslage", "rz.step.work": "Was wir gemacht haben", "rz.step.result": "Ergebnis",
    "rz.before": "Vorher", "rz.after": "Nachher", "rz.back": "← Alle Referenzobjekte",
    "rz.share.label": "Weiterleiten:", "rz.share.native": "Teilen", "rz.share.email": "E-Mail", "rz.share.copy": "Link kopieren", "rz.share.copied": "Kopiert ✓",
    "rz.video.title": "Video-Rundgang", "rz.video.desc": "Gehen Sie durch die Immobilie, als wären Sie bei der Besichtigung.",
    "rz.similar.open": "Das könnte Sie interessieren", "rz.similar.closed": "Aktuell im Angebot", "rz.divider.link": "Alle Referenzobjekte →"
  },
  fr: {
    "rz.eyebrow": "Réalisations", "rz.h1": "Ce que nous avons <em>déjà réalisé.</em>",
    "rz.lead": "Appartements et maisons que nous avons vendus ou loués. Pour chacun, vous voyez dans quel état était le bien, ce que nous en avons fait et comment cela s’est terminé.",
    "rz.stat.count": "biens vendus", "rz.stat.area": "dans les appartements et maisons remis", "rz.stat.time": "en moyenne de l’annonce à la signature",
    "rz.sold": "Vendu", "rz.rented": "Loué", "rz.card.link": "Toute l’histoire →",
    "rz.cta.eyebrow": "Vous avez un bien similaire ?", "rz.cta.title": "Je vous dis combien vous en tirerez et&nbsp;en combien de temps.",
    "rz.cta.text": "L’estimation est gratuite et sans engagement. Je réponds en général sous 24 heures.", "rz.cta.invest": "Investissements actuels",
    "rz.how": "Comment cela s’est passé", "rz.step.start": "Situation de départ", "rz.step.work": "Ce que nous avons fait", "rz.step.result": "Résultat",
    "rz.before": "Avant", "rz.after": "Après", "rz.back": "← Toutes les réalisations",
    "rz.share.label": "Partager :", "rz.share.native": "Partager", "rz.share.email": "E-mail", "rz.share.copy": "Copier le lien", "rz.share.copied": "Copié ✓",
    "rz.video.title": "Visite vidéo", "rz.video.desc": "Parcourez le bien comme si vous étiez à la visite.",
    "rz.similar.open": "Cela pourrait vous intéresser", "rz.similar.closed": "Actuellement disponible", "rz.divider.link": "Toutes les réalisations →"
  },
  it: {
    "rz.eyebrow": "Realizzazioni", "rz.h1": "Quello che abbiamo <em>già fatto.</em>",
    "rz.lead": "Appartamenti e case che abbiamo venduto o affittato. Per ognuno vedi in che stato era l’immobile, cosa abbiamo fatto e come è andata.",
    "rz.stat.count": "immobili venduti", "rz.stat.area": "in appartamenti e case consegnati", "rz.stat.time": "in media dall’annuncio alla firma",
    "rz.sold": "Venduto", "rz.rented": "Affittato", "rz.card.link": "Tutta la storia →",
    "rz.cta.eyebrow": "Hai un immobile simile?", "rz.cta.title": "Ti dico quanto puoi ricavarne e&nbsp;in quanto tempo.",
    "rz.cta.text": "La stima è gratuita e senza impegno. Di solito rispondo entro 24 ore.", "rz.cta.invest": "Investimenti attuali",
    "rz.how": "Com’è andata", "rz.step.start": "Situazione di partenza", "rz.step.work": "Cosa abbiamo fatto", "rz.step.result": "Risultato",
    "rz.before": "Prima", "rz.after": "Dopo", "rz.back": "← Tutte le realizzazioni",
    "rz.share.label": "Condividi:", "rz.share.native": "Condividi", "rz.share.email": "E-mail", "rz.share.copy": "Copia link", "rz.share.copied": "Copiato ✓",
    "rz.video.title": "Video tour", "rz.video.desc": "Visita l’immobile come se fossi alla visita.",
    "rz.similar.open": "Potrebbe interessarti", "rz.similar.closed": "Attualmente disponibili", "rz.divider.link": "Tutte le realizzazioni →"
  },
  es: {
    "rz.eyebrow": "Proyectos realizados", "rz.h1": "Lo que ya <em>hemos hecho.</em>",
    "rz.lead": "Pisos y casas que hemos vendido o alquilado. En cada uno verás en qué estado estaba el inmueble, qué hicimos con él y cómo terminó.",
    "rz.stat.count": "inmuebles vendidos", "rz.stat.area": "en pisos y casas entregados", "rz.stat.time": "de media desde el anuncio hasta la firma",
    "rz.sold": "Vendido", "rz.rented": "Alquilado", "rz.card.link": "Historia completa →",
    "rz.cta.eyebrow": "¿Tienes un inmueble parecido?", "rz.cta.title": "Te digo cuánto puedes conseguir por él y&nbsp;en cuánto tiempo.",
    "rz.cta.text": "La valoración es gratuita y sin compromiso. Suelo responder en 24 horas.", "rz.cta.invest": "Inversiones actuales",
    "rz.how": "Cómo fue", "rz.step.start": "Punto de partida", "rz.step.work": "Qué hicimos", "rz.step.result": "Resultado",
    "rz.before": "Antes", "rz.after": "Después", "rz.back": "← Todos los proyectos",
    "rz.share.label": "Compartir:", "rz.share.native": "Compartir", "rz.share.email": "E-mail", "rz.share.copy": "Copiar enlace", "rz.share.copied": "Copiado ✓",
    "rz.video.title": "Visita en vídeo", "rz.video.desc": "Recorre el inmueble como si estuvieras en la visita.",
    "rz.similar.open": "También te puede interesar", "rz.similar.closed": "Disponibles ahora", "rz.divider.link": "Todos los proyectos →"
  },
  pl: {
    "rz.eyebrow": "Realizacje", "rz.h1": "Co mamy już <em>za sobą.</em>",
    "rz.lead": "Mieszkania i domy, które sprzedaliśmy lub wynajęliśmy. Przy każdym zobaczysz, w jakim stanie była nieruchomość, co z nią zrobiliśmy i jak się skończyło.",
    "rz.stat.count": "sprzedanych nieruchomości", "rz.stat.area": "w przekazanych mieszkaniach i domach", "rz.stat.time": "średnio od ogłoszenia do podpisu",
    "rz.sold": "Sprzedane", "rz.rented": "Wynajęte", "rz.card.link": "Cała historia →",
    "rz.cta.eyebrow": "Masz podobną nieruchomość?", "rz.cta.title": "Powiem ci, ile za nią dostaniesz i&nbsp;jak szybko.",
    "rz.cta.text": "Wycena jest bezpłatna i niezobowiązująca. Odpowiadam zwykle w ciągu 24 godzin.", "rz.cta.invest": "Aktualne inwestycje",
    "rz.how": "Jak to przebiegło", "rz.step.start": "Stan wyjściowy", "rz.step.work": "Co zrobiliśmy", "rz.step.result": "Wynik",
    "rz.before": "Przed", "rz.after": "Po", "rz.back": "← Wszystkie realizacje",
    "rz.share.label": "Przekaż dalej:", "rz.share.native": "Udostępnij", "rz.share.email": "E-mail", "rz.share.copy": "Kopiuj link", "rz.share.copied": "Skopiowano ✓",
    "rz.video.title": "Wideo prezentacja", "rz.video.desc": "Przejdź przez nieruchomość, jakbyś był na oglądaniu.",
    "rz.similar.open": "Może cię zainteresować", "rz.similar.closed": "Aktualnie w ofercie", "rz.divider.link": "Wszystkie realizacje →"
  },
  ru: {
    "rz.eyebrow": "Реализации", "rz.h1": "Что мы <em>уже сделали.</em>",
    "rz.lead": "Квартиры и дома, которые мы продали или сдали в аренду. По каждому видно, в каком состоянии был объект, что мы с ним сделали и чем всё закончилось.",
    "rz.stat.count": "проданных объектов", "rz.stat.area": "в переданных квартирах и домах", "rz.stat.time": "в среднем от объявления до подписания",
    "rz.sold": "Продано", "rz.rented": "Сдано", "rz.card.link": "Вся история →",
    "rz.cta.eyebrow": "У вас похожая недвижимость?", "rz.cta.title": "Скажу, сколько вы за неё получите и&nbsp;как быстро.",
    "rz.cta.text": "Оценка бесплатна и ни к чему не обязывает. Обычно отвечаю в течение 24 часов.", "rz.cta.invest": "Актуальные инвестиции",
    "rz.how": "Как это было", "rz.step.start": "Исходное состояние", "rz.step.work": "Что мы сделали", "rz.step.result": "Результат",
    "rz.before": "До", "rz.after": "После", "rz.back": "← Все реализации",
    "rz.share.label": "Поделиться:", "rz.share.native": "Поделиться", "rz.share.email": "E-mail", "rz.share.copy": "Копировать ссылку", "rz.share.copied": "Скопировано ✓",
    "rz.video.title": "Видеообзор", "rz.video.desc": "Пройдитесь по объекту, как будто вы на просмотре.",
    "rz.similar.open": "Вас может заинтересовать", "rz.similar.closed": "Сейчас в продаже", "rz.divider.link": "Все реализации →"
  },
  ja: {
    "rz.eyebrow": "実績", "rz.h1": "これまでの<em>実績。</em>",
    "rz.lead": "私たちが売却・賃貸した住宅と一戸建て。それぞれの物件の当初の状態、私たちが行ったこと、そして結果をご覧いただけます。",
    "rz.stat.count": "件の売却物件", "rz.stat.area": "引き渡した住宅の合計面積", "rz.stat.time": "掲載から契約までの平均期間",
    "rz.sold": "売却済み", "rz.rented": "賃貸済み", "rz.card.link": "詳しく見る →",
    "rz.cta.eyebrow": "似た物件をお持ちですか？", "rz.cta.title": "いくらで、どのくらいの期間で売れるかお伝えします。",
    "rz.cta.text": "価格査定は無料・義務なしです。通常24時間以内にご連絡します。", "rz.cta.invest": "現在の投資物件",
    "rz.how": "経緯", "rz.step.start": "当初の状態", "rz.step.work": "行ったこと", "rz.step.result": "結果",
    "rz.before": "ビフォー", "rz.after": "アフター", "rz.back": "← 実績一覧へ",
    "rz.share.label": "共有：", "rz.share.native": "共有", "rz.share.email": "メール", "rz.share.copy": "リンクをコピー", "rz.share.copied": "コピーしました ✓",
    "rz.video.title": "動画ツアー", "rz.video.desc": "内覧に来たような感覚で物件をご覧ください。",
    "rz.similar.open": "こちらもおすすめ", "rz.similar.closed": "現在の物件", "rz.divider.link": "実績一覧 →"
  },
  zh: {
    "rz.eyebrow": "成交案例", "rz.h1": "我们<em>已完成的项目。</em>",
    "rz.lead": "我们已出售或出租的公寓和房屋。每个案例都展示房产最初的状态、我们做了什么以及最终结果。",
    "rz.stat.count": "套已售房产", "rz.stat.area": "已交付公寓和房屋的面积", "rz.stat.time": "从挂牌到签约的平均时间",
    "rz.sold": "已售", "rz.rented": "已租", "rz.card.link": "完整故事 →",
    "rz.cta.eyebrow": "您有类似的房产吗？", "rz.cta.title": "我会告诉您能卖多少钱、多快能卖出。",
    "rz.cta.text": "估价免费且无义务。我通常在24小时内回复。", "rz.cta.invest": "当前投资机会",
    "rz.how": "过程回顾", "rz.step.start": "初始状态", "rz.step.work": "我们做了什么", "rz.step.result": "结果",
    "rz.before": "之前", "rz.after": "之后", "rz.back": "← 所有案例",
    "rz.share.label": "分享：", "rz.share.native": "分享", "rz.share.email": "电子邮件", "rz.share.copy": "复制链接", "rz.share.copied": "已复制 ✓",
    "rz.video.title": "视频看房", "rz.video.desc": "像亲临现场一样浏览这套房产。",
    "rz.similar.open": "您可能也感兴趣", "rz.similar.closed": "当前在售", "rz.divider.link": "所有案例 →"
  }
};
  var T = window.translations || (window.translations = {});
  for (var lang in data) {
    T[lang] = T[lang] || {};
    for (var k in data[lang]) T[lang][k] = data[lang][k];
  }
  if (typeof window.setLanguage === 'function') {
    try { window.setLanguage(document.documentElement.getAttribute('lang') || 'cs'); } catch (e) {}
  }
})();
