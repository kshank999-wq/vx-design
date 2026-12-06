/**
 * The help in French. Same topic ids as the English in lib/help.ts. Button and tab names are in **bold** exactly as they
 * appear on screen in French; screens not yet translated still show English names, so those are kept in English here
 * until their screen is translated.
 */
import type { Help } from "@/lib/help";

export const fr: Help = {
  groups: ["Pour commencer", "Le plan", "Le travail", "Vos décisions", "Voir la conception", "Vos fichiers", "Se repérer"],
  topics: [
    { id: "getting-started", group: "Pour commencer", title: "Votre premier projet, étape par étape",
      summary: "Cinq courtes étapes vous mènent d'une idée à un plan à approuver ; la page Overview montre toujours la suivante.",
      body: [
        "Quand vous ouvrez un nouveau projet, la page Overview affiche une carte **Pour commencer** : l'étape suivante, une phrase sur ce qu'il faut faire, et un bouton qui y mène directement.",
        { steps: [
          "**Dites-nous ce que vous voulez fabriquer** : un nom et une phrase sur ce qu'il fait.",
          "**Montrez à quoi il devrait ressembler** : croquis, photos ou images de produits que vous aimez.",
          "**Répondez à quelques questions** : à qui il s'adresse, où il sera vendu, comment il est alimenté et comment il se connecte.",
          "**Ajoutez vos documents** : la description écrite du produit (le cahier des charges). Nous en tirons les exigences.",
          "**Vérifiez et faites le plan** : voyez ce qui manque encore, puis appuyez sur **Faire le plan**.",
        ] },
        "Vous pouvez sauter une étape et y revenir. Tout est enregistré au fur et à mesure. Ensuite, la carte vous mène à l'approbation du plan, puis au lancement du travail.",
        "Pas de description écrite ? Utilisez plutôt l'**assistant d'exigences** : vous répondez à des questions simples et nous rédigeons les exigences avec vous.",
      ], see: ["plan-page", "your-mock-up"] },

    { id: "requirements", group: "Pour commencer", title: "Les exigences",
      summary: "Une exigence est une chose que le produit doit faire ou être, tirée de vos documents et reliée à la phrase exacte d'où elle vient.",
      body: [
        "Nous lisons votre cahier des charges et en tirons chaque chose que le produit doit faire ou être (une exigence), par exemple « fonctionne 8 heures sur une charge ». Chacune renvoie à la phrase d'où elle vient.",
        "Les exigences **unclear** (pas claires) peuvent se lire de plusieurs façons ; la raison est notée avec elles. Confirmez celles qui sont justes et rejetez celles qui ne s'appliquent pas avant de faire le plan.",
      ] },

    { id: "plan-page", group: "Le plan", title: "Le plan",
      summary: "Le plan est la liste des étapes de conception, dans l'ordre, chacune avec une durée estimée ; rien n'est construit avant votre approbation.",
      body: [
        "**Plan** dans le menu du projet montre le dernier plan : la nouvelle version qui vous attend, ou celle en usage. Chaque étape indique le type de travail, son niveau de risque, et si elle **asks for your OK** (attend votre accord) avant que le travail continue.",
        "Chaque étape est surlignée de la couleur de la version du plan qui l'a modifiée en dernier, et la liste **Changes** montre chaque changement, du plus récent au plus ancien. Cliquez sur un changement pour aller à son étape. **Technical details** sous chaque étape montre son code, ce qui la précède et les exigences qu'elle couvre.",
        "Pour modifier une étape vous-même, appuyez sur **Make a new version to change it**, puis **Edit this step**.",
      ], see: ["approving-a-plan", "plan-updates"] },

    { id: "approving-a-plan", group: "Le plan", title: "Approuver un plan",
      summary: "C'est vous qui approuvez le plan, jamais l'agent de conception ; avant, la page montre exactement ce qui change et quelles étapes seront refaites.",
      body: [
        "**C'est vous. L'agent de conception n'approuve jamais rien ; il ne fait que suggérer.** Avant votre décision, la page du plan indique **What changes if you approve** (ce qui change si vous approuvez) :",
        { list: [
          "les étapes **retirées**, **modifiées** (ce qu'elles disaient et ce qu'elles disent maintenant) et **nouvelles** ;",
          "les étapes à faire (ou refaire), dans l'ordre, chacune avec la raison ;",
          "les étapes déjà faites et toujours valables : leur travail est conservé. Cochez celles que vous voulez quand même refaire.",
        ] },
        "Puis choisissez :",
        { list: [
          "**✓ Approve and start the run** : ce plan devient celui en usage et le travail démarre, avec vos dernières limites et réglages.",
          "**Approve only** : approuver maintenant et lancer le travail plus tard, depuis la même page.",
          "**Send it back with notes** : dire ce qui doit changer.",
        ] },
        "La première fois, le plan est comparé à vos images de concept et maquettes. S'ils ne concordent pas, les différences apparaissent en haut : choisissez **Approve anyway, as it is**, ou **Yes, update the plan** pour faire une seule version corrigée. Un ingénieur voit **Submit to the owner for approval** à la place.",
        "Un brouillon fait avant l'approbation d'un plan plus récent est marqué périmé : l'approuver annulerait les changements plus récents. Appuyez sur **Archive this draft** pour le ranger (il est conservé, jamais supprimé).",
      ] },

    { id: "plan-updates", group: "Le plan", title: "Mises à jour du plan proposées",
      summary: "Quand du nouveau survient, l'agent de conception propose de modifier le plan ; rien ne change tant que vous n'avez pas dit oui et approuvé.",
      body: [
        "Les suggestions viennent de ce que vous écrivez dans la discussion, ou de la comparaison du plan avec vos concepts et maquettes. Chacune apparaît dans la discussion et sous **Proposed plan updates** dans l'espace de travail et la page des questions. C'est une seule décision, où que vous la preniez :",
        { list: [
          "**Yes, update the plan** crée un nouveau brouillon ; rien ne change avant votre approbation ;",
          "**Not needed** (ou **No, carry on** quand le travail avait été mis en pause) la ferme ;",
          "dès qu'un plan plus récent est approuvé, les anciennes suggestions sont périmées et disparaissent : une vieille idée ne peut jamais annuler une décision plus récente.",
        ] },
        "Le plan est mis à jour, pas refait : seules les étapes touchées par le changement sont refaites.",
      ] },

    { id: "runs", group: "Le travail", title: "Ce qu'est une exécution (run)",
      summary: "Une exécution, c'est l'ordinateur de conception qui suit un plan approuvé, étape par étape.",
      body: [
        "Une **exécution** (run) suit un plan approuvé dans l'ordre : exigences, schémas électriques, pièces, cartes, boîtier, fichiers pour l'usine. Les exécutions sont numérotées dans l'ordre de leur lancement. Une seule exécution d'un plan travaille à la fois ; si vous relancez une ancienne, son travail fini est conservé et les étapes non terminées sont reprises.",
        "Couleurs : **vert** en cours, **ambre** arrêtée ou en pause et en attente de vous, **gris** remplacée par une exécution plus récente, **rouge** annulée ou en échec, **bleu** terminée.",
        "Vous pouvez fermer le navigateur : le travail continue, et le résumé est sur la page de l'exécution quand il est fini.",
      ], see: ["why-a-run-stops", "what-you-need-to-do"] },

    { id: "attempts", group: "Le travail", title: "Les essais d'une étape (attempts)",
      summary: "Un essai est une tentative complète d'une étape ; quelques-uns, c'est normal, mais le même échec encore et encore veut dire que d'autres essais n'aideront pas.",
      body: [
        "Un **essai** (attempt) est une tentative complète d'une étape, depuis le début. Pour une carte, un essai, c'est :",
        { steps: [
          "l'agent de conception place toutes les pièces sur la carte ;",
          "le routeur trace les pistes de cuivre entre elles ;",
          "s'il reste des connexions, les pièces sont réarrangées et il réessaie, jusqu'à 4 tours ;",
          "si ce n'est toujours pas entièrement connecté après le 4e tour, l'essai a échoué.",
        ] },
        "Le nombre compte tous les essais de cette étape, toutes exécutions confondues. Il augmente quand une exécution réessaie seule une étape échouée, ou quand vous appuyez sur **Try again**, sur une correction suggérée, ou sur **Bring back and do it now**. Les interruptions ne comptent pas : quand un ordinateur de conception redémarre, l'étape continue comme le même essai.",
        "**Un nombre élevé, est-ce grave ?** Quelques-uns, c'est normal : chaque essai apprend du précédent. Le même échec encore et encore (par exemple « 40 connexions restantes ») veut dire que l'étape tourne en rond, et chaque essai coûte de l'argent. Changez plutôt quelque chose : appuyez sur une correction suggérée (comme « Make the board bigger »), sur **Give guidance** pour donner des consignes dans vos mots, ou sur **Put on hold and move on**.",
      ] },

    { id: "progress", group: "Le travail", title: "La barre de progression",
      summary: "Une estimation de l'avancement d'une étape et du temps restant, d'après la durée d'étapes semblables dans votre projet.",
      body: [
        "Chaque étape en cours affiche une barre de progression estimée et le temps restant. Elle se base sur la durée des étapes du même type déjà finies dans votre projet et, pour les étapes qui travaillent par tours, sur le tour en cours.",
        "Elle n'affiche jamais 100 % avant que l'étape soit vraiment finie. Elle devient **ambre** et indique « taking longer than usual » quand une étape dépasse nettement sa durée normale. L'estimation s'améliore à mesure que des étapes se terminent.",
      ] },

    { id: "what-you-need-to-do", group: "Le travail", title: "Ce que vous avez à faire",
      summary: "La boîte d'une exécution qui liste tout ce qui vous attend : problèmes, résultats à approuver, étapes en attente et questions.",
      body: [
        { list: [
          "**Could not finish** : une étape a échoué. Lisez ce qui s'est passé, puis appuyez sur une correction suggérée, **Try again**, **Give guidance** ou **Put on hold and move on**.",
          "**Waiting for you** : des résultats à approuver ou à renvoyer.",
          "**On hold** : des étapes que vous avez choisi de sauter pour l'instant. La suite a continué sans leur résultat. Appuyez sur **Do it now** quand elles peuvent être faites.",
          "**Saved for later** : des étapes mises de côté. Appuyez sur **Bring back and do it now** pour les lancer.",
          "**Questions** : ce que le travail de conception vous demande de décider. Le travail n'attend pas, mais vos réponses guident les étapes suivantes.",
        ] },
      ] },

    { id: "why-a-run-stops", group: "Le travail", title: "Pourquoi une exécution s'arrête",
      summary: "Une exécution s'arrête quand plus rien ne peut avancer sans vous : une étape a échoué, quelque chose attend votre accord, ou une limite est atteinte.",
      body: [
        "Chaque exécution a sa propre **limite d'IA** et sa **limite de temps de calcul**, fixées au lancement. Le forfait de votre compte peut aussi avoir une allocation mensuelle ; une fois épuisée, les exécutions s'arrêtent jusqu'au 1er du mois ou jusqu'à un changement de forfait. Le haut de la page de l'exécution indique la raison.",
      ] },

    { id: "pause", group: "Le travail", title: "Mettre en pause et donner de nouvelles consignes",
      summary: "Mettez le travail en pause à tout moment ; écrivez vos nouvelles consignes dans la discussion et le plan est vérifié avant que quoi que ce soit d'autre soit construit.",
      body: [
        "**⏸ Pause** et **▶ Resume** sont à côté de l'état de l'exécution. En pause, la page indique toujours ce que l'exécution faisait et ce qui vient ensuite.",
        "Pour donner de nouvelles consignes, écrivez-les dans la discussion. Quand votre message apporte une information ou une décision nouvelle (par exemple « le boîtier est maintenant en plastique moulé, pas en aluminium »), l'agent de conception :",
        { steps: [
          "met le travail en pause, pour que plus rien ne soit construit sur l'ancien plan ;",
          "le compare à chaque étape, aux exigences, aux concepts et aux maquettes, et liste les différences ;",
          "propose le plan mis à jour et demande « Is this correct? ».",
        ] },
        "Appuyez sur **Yes, update the plan** pour créer la nouvelle version (puis approuvez-la dans la page Plan), ou sur **No, carry on** pour reprendre comme avant.",
      ] },

    { id: "guidance", group: "Le travail", title: "Donner des consignes à une étape",
      summary: "Dites à une étape, dans vos mots, ce qu'elle doit faire autrement ; son prochain essai les suit.",
      body: [
        "Sur la page de l'exécution, choisissez une étape dans la discussion et écrivez ce qu'elle doit faire autrement. Son prochain essai suit vos consignes, et l'étape affiche **Following your guidance** pendant qu'elle travaille. **What it is doing** montre ce que l'étape doit produire ; si cela semble faux, dites-le dans la discussion ou appuyez sur **⏸ Pause**.",
      ] },

    { id: "questions", group: "Vos décisions", title: "Répondre aux questions",
      summary: "Les questions sont des décisions que le travail de conception attend de vous ; chaque choix indique ce qu'il entraîne.",
      body: [
        "La page des questions liste ce que le travail de conception vous demande de décider. Chaque choix indique ce qui se passe si vous le prenez : ce qui change dans le produit, et l'effet sur le coût ou les délais. Si ce n'est pas le cas, appuyez sur **Explain what each choice leads to**.",
        "**Use all the recommendations** répond à toutes les questions ouvertes avec le choix recommandé, en une fois. **This doesn't apply** ferme une question qui ne vous concerne pas. Pas sûr ? Appuyez sur **I have a question about this** pour demander d'abord.",
      ] },

    { id: "approving-results", group: "Vos décisions", title: "Approuver le résultat d'une étape",
      summary: "Certaines étapes attendent votre accord ; l'approuver permet aux étapes qui en dépendent de démarrer.",
      body: [
        "Quand une étape attend votre accord, son résultat est sous **Waiting for you**. La page indique ce qu'entraîne chaque choix : **Approve** laisse démarrer les étapes qui en dépendent ; **Send back with a note** la fait réessayer en suivant votre note.",
      ] },

    { id: "reports", group: "Voir la conception", title: "Lire un rapport",
      summary: "Chaque rapport commence par un résumé simple : un verdict, quelques phrases et ce qu'il faut faire ; le détail technique suit.",
      body: [
        "Chaque résultat de vérification (câblage, règles de la carte, liste des pièces, alimentation, ajustement du boîtier, fichiers pour l'usine) commence par un résumé :",
        { list: ["**✓ Looks good** : rien à faire.", "**! Worth a look** : réussi, avec des remarques à lire.", "**✕ Needs fixing** : en général, l'agent de conception le corrige au prochain essai ; le résumé dit si vous avez quelque chose à faire."] },
        "**The technical detail** en dessous est le rapport complet, pour les ingénieurs. **Download** est en haut.",
      ] },

    { id: "viewer", group: "Voir la conception", title: "La visionneuse (espace de travail)",
      summary: "Le centre de l'espace de travail montre la conception en onglets : fichiers, schémas, cartes, 3D et concepts.",
      body: [
        { list: [
          "**Files** : tout ce que les étapes ont produit, regroupé par étape ;",
          "**Circuit drawing** : le schéma électrique de chaque carte. Zoomez avec + et −, faites glisser pour vous déplacer ;",
          "**Board design** : chaque carte (le routage), vue de dessus et de dessous ;",
          "**3D view** : chaque carte avec ses pièces, le boîtier assemblé (couvercle transparent) et le boîtier ouvert ;",
          "**Concepts** : votre maquette et les images de concept.",
        ] },
        "Choisissez la carte avec les boutons sous les onglets. Le travail en cours s'affiche aussi, marqué « Work in progress, not checked yet » ; « Accepted » veut dire que ses vérifications ont réussi et qu'il a été approuvé.",
      ] },

    { id: "casing", group: "Voir la conception", title: "Le boîtier autour de l'écran",
      summary: "Quand le produit a un écran, le boîtier est conçu autour de l'écran et de chaque carte, et vérifié pour que tout tienne.",
      body: [
        "La face avant (le couvercle) a une ouverture sur l'écran, avec un petit espace derrière pour un joint qui le maintient. L'arrière porte la carte principale sur des plots, avec les autres cartes à côté. Les parois sont légèrement inclinées quand le boîtier sera moulé, pour qu'un prototype imprimé ait déjà la forme finale.",
        "La vérification d'ajustement mesure chaque pièce, chaque carte et l'écran par rapport aux deux moitiés. Si quelque chose touche, l'étape dit quoi et réessaie. Vérifiez les dimensions sur la page du boîtier, et dites dans la discussion si quelque chose doit être placé ailleurs.",
      ] },

    { id: "your-mock-up", group: "Voir la conception", title: "Votre maquette est le concept",
      summary: "Une maquette que vous ajoutez sert d'apparence au produit ; le plan et le boîtier sont vérifiés par rapport à elle.",
      body: [
        "Une maquette ajoutée dans Inputs sert de concept. Pour l'enregistrer comme apparence décidée, ouvrez Concepts et appuyez sur **Freeze REF-n as the concept**. Les images de concept dessinées par l'IA sont facultatives.",
      ] },

    { id: "to-do", group: "Vos fichiers", title: "Fichiers à télécharger pour nous (To do)",
      summary: "Une liste de fiches techniques et de formes 3D dont la conception a besoin et que seuls les fabricants publient ; téléchargez-les et ajoutez-les dans Inputs.",
      body: [
        "Certains fichiers ne se trouvent que sur les sites des fabricants : fiches techniques, formes 3D (fichiers STEP) et plans. **To do** liste chacun : quelle pièce, pourquoi c'est utile et où chercher, avec **Search the web for it**. Téléchargez-le, ajoutez-le dans Inputs, et l'élément se coche tout seul.",
        "Seules les pièces dont la forme compte pour le boîtier sont listées (connecteurs, boutons, batterie, écran, modules, lecteurs de carte). Les résistances, condensateurs et puces standard ont déjà des formes exactes. Quand vous téléchargez un fichier STEP, choisissez **STEP AP214**.",
        "**Print checklist** imprime la liste avec des cases à cocher et des lignes « Assigned to » et « Done on », pour répartir le travail.",
      ] },

    { id: "compressed", group: "Vos fichiers", title: "Fichiers compressés (ZIP et autres)",
      summary: "Déposez des fichiers ZIP, 7-Zip, RAR ou tar dans Inputs ; ils sont décompressés et les fiches techniques et formes 3D conservées.",
      body: [
        "Déposez des fichiers compressés n'importe où dans Inputs (sauf Prior work, où un ZIP est une conception venant d'un autre logiciel) : ZIP, 7-Zip, RAR, tar, .tar.gz et semblables. Ils sont décompressés, y compris les archives dans les archives, et les fiches techniques et formes 3D sont conservées et rattachées à leurs pièces. Les autres fichiers (images, programmes, installateurs) sont écartés.",
      ] },

    { id: "chat", group: "Se repérer", title: "Parler à l'agent de conception",
      summary: "Demandez ce que veut dire quelque chose, ou dites au travail de conception quoi faire, dans la discussion de chaque page de projet.",
      body: [
        "Sur la page de l'exécution, la discussion est la colonne de gauche ; ailleurs, appuyez sur **Ask the design agent** en bas à droite. Demandez ce que veut dire quelque chose, ou écrivez une consigne que le travail de conception doit suivre.",
      ], see: ["pause", "guidance"] },

    { id: "read-aloud", group: "Se repérer", title: "Écouter au lieu de lire",
      summary: "Le bouton haut-parleur en haut à droite lit la page à voix haute, en surlignant chaque partie au fur et à mesure.",
      body: [
        "Appuyez sur le bouton haut-parleur en haut à droite. Il lit la page une partie à la fois et surligne la partie lue. Vous pouvez mettre en pause, revenir, avancer et changer la vitesse. Pour n'écouter qu'une partie, sélectionnez-la d'abord. Il utilise la voix de votre navigateur, dans la langue choisie : c'est gratuit et rien ne quitte votre ordinateur.",
      ] },

    { id: "badges", group: "Se repérer", title: "Pastilles et alertes",
      summary: "Les nombres sur le menu du projet montrent ce qui vous attend ; une note apparaît en bas à droite quand il se passe quelque chose de nouveau.",
      body: [
        "Le menu du projet montre ce qui vous attend : versions du plan à approuver, mises à jour du plan proposées, si une exécution est **running**, **paused** ou **stopped**, résultats **to approve**, **problems**, et questions ouvertes.",
        "Quand il se passe quelque chose de nouveau pendant que vous êtes sur le site, une note apparaît en bas à droite. Appuyez une fois sur **🔔 Turn on alerts** pour recevoir aussi des notifications sur votre ordinateur.",
      ] },

    { id: "long-text", group: "Se repérer", title: "Les textes longs",
      summary: "Les longues descriptions montrent les premières lignes ; appuyez sur Read more pour lire la suite.",
      body: ["Les longues descriptions (ce que fait une étape, vos consignes, les résumés) montrent les premières lignes avec **Read more** pour ouvrir la suite sur place."] },
  ],
  text: {
    title: "Aide",
    intro: "Des réponses simples sur l'utilisation de VX Design : choisissez un sujet, ou cherchez un mot.",
    search: "Chercher dans l'aide",
    searchButton: "Chercher",
    noMatch: (q) => `Rien ne correspond à « ${q} ». Essayez un mot plus court, ou demandez à l'agent de conception.`,
    seeAlso: "Voir aussi",
    all: "Tous les sujets d'aide",
    more: "En savoir plus",
    stillStuck: "Toujours bloqué ? Demandez à l'agent de conception dans la discussion de n'importe quelle page de projet : il peut expliquer tout ce qui est à l'écran.",
  },
};
