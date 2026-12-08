/**
 * The plain summary at the top of every report: one verdict, a few everyday sentences, and what to do next. The
 * technical tables follow underneath, unchanged. Each report type builds its summary from its own numbers (below), so the
 * words always match the detail. Every builder takes the language last (English by default).
 */
import { HelpTip } from "@/components/Help";
import type { Locale } from "@/lib/locale";
export type Level = "good" | "look" | "fix";
export interface Summary { level: Level; headline: string; points: string[]; todo: string }

const BADGE: Record<Locale, Record<Level, string>> = {
  en: { good: "✓ Looks good", look: "! Worth a look", fix: "✕ Needs fixing" },
  fr: { good: "✓ Tout va bien", look: "! À regarder", fix: "✕ À corriger" },
};
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
/** "1 part has" / "2 parts have". */
const nv = (k: number, one: string, many = `${one}s`) => `${n(k, one, many)} ${k === 1 ? "has" : "have"}`;
/** French counts: 0 and 1 take the singular. */
const fn = (k: number, one: string, many = `${one}s`) => `${k} ${k > 1 ? many : one}`;
const fs = (k: number, one: string, many: string) => (k > 1 ? many : one);

export function ReportSummary({ s, locale = "en" }: { s: Summary; locale?: Locale }) {
  return (
    <div className={`report-summary rs-${s.level}`} data-testid="report-summary" data-level={s.level}>
      <div className="row tight wrap"><span className="rs-badge">{BADGE[locale][s.level]}</span><HelpTip topic="reports" /><strong className="rs-headline">{s.headline}</strong></div>
      {s.points.length > 0 && <ul>{s.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
      <p className="rs-todo"><strong>{locale === "fr" ? "Que faire :" : "What to do:"}</strong> {s.todo}</p>
    </div>
  );
}

/** The technical part of a report, under its own heading. */
export function TechHeading({ locale = "en" }: { locale?: Locale }) {
  return <h3 className="rs-tech" id="technical-detail">{locale === "fr" ? "Le détail technique (en anglais)" : "The technical detail"}</h3>;
}

export function ercSummary(errors: number, warnings: number, L: Locale = "en"): Summary {
  if (L === "fr") return errors
    ? { level: "fix", headline: `Le schéma électrique a ${fn(errors, "erreur de câblage", "erreurs de câblage")}.`, points: [
        "La vérification du câblage a trouvé des broches mal connectées ou pas connectées du tout.",
        warnings ? `Il y a aussi ${fn(warnings, "remarque")}, en général sans conséquence.` : ""].filter(Boolean),
        todo: "Rien de votre côté : l'agent de conception les corrige au prochain essai de l'étape. Si l'échec se répète, renvoyez l'étape avec une note." }
    : { level: warnings ? "look" : "good", headline: "Le schéma électrique est bien câblé.", points: [
        "Chaque broche est connectée comme les composants l'attendent : pas de court-circuit, pas de fil libre.",
        warnings ? `${fn(warnings, "petite remarque", "petites remarques")} ci-dessous, en général sans conséquence (par exemple une broche laissée libre exprès).` : ""].filter(Boolean),
        todo: "Rien : cette vérification est réussie." };
  return errors
    ? { level: "fix", headline: `The circuit drawing has ${n(errors, "wiring mistake")}.`, points: [
        "The wiring check found pins that are connected wrongly or not at all.",
        warnings ? `There are also ${n(warnings, "note")}, which are usually harmless.` : ""].filter(Boolean),
        todo: "Nothing yourself: the design agent fixes these when the step is tried again. If it keeps failing, send the step back with a note." }
    : { level: warnings ? "look" : "good", headline: "The circuit drawing is wired correctly.", points: [
        "Every pin is connected the way the parts expect: no shorts, no loose wires.",
        warnings ? `${n(warnings, "small note")} below, usually harmless (for example a pin left unused on purpose).` : ""].filter(Boolean),
        todo: "Nothing: this check passed." };
}

export function drcSummary(errors: number, warnings: number, unrouted: number, parity: number, L: Locale = "en"): Summary {
  const f = L === "fr";
  if (unrouted || errors || parity) {
    return f ? { level: "fix", headline: "Le circuit imprimé n'est pas encore terminé.", points: [
      unrouted ? `${fn(unrouted, "connexion")} encore à tracer en pistes de cuivre.` : "",
      errors ? `${fn(errors, "endroit")} où des pistes ou des composants sont trop proches pour l'usine.` : "",
      parity ? `${fn(parity, "différence")} entre la carte et le schéma électrique.` : ""].filter(Boolean),
      todo: "Rien de votre côté : l'agent de conception continue d'y travailler. Une carte ne peut pas être commandée tant que ce n'est pas réglé." }
    : { level: "fix", headline: "The board design isn't finished yet.", points: [
      unrouted ? `${n(unrouted, "connection")} still to be drawn as copper tracks.` : "",
      errors ? `${n(errors, "place")} where tracks or parts are too close together for the factory.` : "",
      parity ? `${n(parity, "difference")} between the board and the circuit drawing.` : ""].filter(Boolean),
      todo: "Nothing yourself: the design agent keeps working on it. A board can't be ordered until this is clear." };
  }
  return f ? { level: warnings ? "look" : "good", headline: "Le circuit imprimé respecte les règles de l'usine.", points: [
    "Chaque connexion est tracée en cuivre, rien n'est trop proche, et la carte correspond au schéma électrique.",
    warnings ? `${fn(warnings, "petite remarque", "petites remarques")}, en général esthétiques (par exemple du texte près d'une pastille).` : ""].filter(Boolean),
    todo: "Rien : cette vérification est réussie." }
  : { level: warnings ? "look" : "good", headline: "The board design follows the factory's rules.", points: [
    "Every connection is drawn as copper, nothing is too close together, and the board matches the circuit drawing.",
    warnings ? `${n(warnings, "small note")}, usually cosmetic (for example text near a pad).` : ""].filter(Boolean),
    todo: "Nothing: this check passed." };
}

export function modelsSummary(found: number, total: number, L: Locale = "en"): Summary {
  const missing = total - found;
  if (L === "fr") return { level: missing ? "look" : "good",
    headline: missing ? `${found} composants sur ${total} ont une forme 3D ; ${missing} ${fs(missing, "n'en a pas", "n'en ont pas")}.` : `Les ${total} composants ont une forme 3D.`,
    points: ["Les formes 3D servent à vérifier que les composants tiennent dans le boîtier et à dessiner les images 3D.",
      "Ce sont des formes standard pour chaque taille de boîtier, pas le modèle exact du fabricant : les composants hauts et les connecteurs méritent une vérification avec la fiche technique."],
    todo: missing ? "Pour un composant sans forme, téléchargez le fichier STEP du fabricant (voir À faire) pour que la vérification du boîtier puisse l'inclure." : "Rien." };
  return { level: missing ? "look" : "good",
    headline: missing ? `${found} of ${total} parts have a 3D shape; ${missing} ${missing === 1 ? "doesn't" : "don't"}.` : `All ${total} parts have a 3D shape.`,
    points: ["The 3D shapes are used to check the parts fit inside the casing and to draw the 3D pictures.",
      "They are standard shapes for each package size, not the maker's exact model: tall parts and connectors are worth checking against the datasheet."],
    todo: missing ? "For a part without a shape, download the maker's STEP file (see To do) so the casing check can include it." : "Nothing." };
}

export function fabSummary(drcOk: boolean, gerbersOk: boolean, assemblyOk: boolean, lcscMissing: number, w: number, h: number, layers: number, L: Locale = "en"): Summary {
  const ok = drcOk && gerbersOk && assemblyOk;
  if (L === "fr") return { level: !ok ? "fix" : lcscMissing ? "look" : "good",
    headline: ok ? "Les fichiers d'usine sont complets et correspondent à la carte." : "Les fichiers d'usine ont un problème et ne doivent pas encore être commandés.",
    points: [`La carte fait ${w} × ${h} mm avec ${layers} couches de cuivre.`,
      drcOk ? "La carte a réussi sa vérification des règles de tracé." : "La carte échoue encore à sa vérification des règles de tracé.",
      gerbersOk ? "Les fichiers de fabrication ont été relus par un programme distinct et correspondent à la carte." : "Les fichiers de fabrication ne correspondent pas à la carte.",
      assemblyOk ? "La liste des composants et leurs positions correspondent à la carte." : "La liste des composants ou leurs positions ne correspondent pas à la carte.",
      lcscMissing ? `${fn(lcscMissing, "composant n'a", "composants n'ont")} pas encore de numéro de stock chez l'assembleur, ${fs(lcscMissing, "il ne peut donc pas y être posé", "ils ne peuvent donc pas y être posés")} automatiquement.` : ""].filter(Boolean),
    todo: ok ? "Vérifiez la fiche de commande ci-dessous, puis téléversez les fichiers sur le site du fabricant de cartes quand vous êtes prêt. VX Design ne passe jamais de commande à votre place."
      : "Rien de votre côté : l'étape doit être refaite une fois que la carte réussit ses vérifications." };
  return { level: !ok ? "fix" : lcscMissing ? "look" : "good",
    headline: ok ? "The factory files are complete and match the board." : "The factory files have a problem and shouldn't be ordered yet.",
    points: [`The board is ${w} × ${h} mm with ${layers} copper layers.`,
      drcOk ? "The board passed its layout rules check." : "The board still fails its layout rules check.",
      gerbersOk ? "The manufacturing files were read back by a separate program and match the board." : "The manufacturing files don't match the board.",
      assemblyOk ? "The parts list and the part positions match the board." : "The parts list or the part positions don't match the board.",
      lcscMissing ? `${nv(lcscMissing, "part")} no stock number at the assembly factory yet, so ${lcscMissing === 1 ? "it" : "they"} can't be fitted there automatically.` : ""].filter(Boolean),
    todo: ok ? "Check the order card below, then upload the files to the board factory's site when you're ready. VX Design never places orders for you."
      : "Nothing yourself: the step needs to run again once the board passes its checks." };
}

export function bomSummary(c: { lines: number; sourced: number; errors: number; warnings: number }, perBoard: string | null, boards: number | null, live: boolean,
  atScale?: { boards: number; perBoard: string } | null, L: Locale = "en"): Summary {
  const missing = c.lines - c.sourced;
  const level: Level = c.errors || missing ? "fix" : c.warnings || !live ? "look" : "good";
  if (L === "fr") return { level,
    headline: missing ? `${c.sourced} composants sur ${c.lines} ont été trouvés en stock ; ${missing} ${fs(missing, "ne l'a pas été", "ne l'ont pas été")}.` : `Les ${c.lines} composants ont été trouvés en stock.`,
    points: [perBoard ? `Les composants d'une carte coûtent environ ${perBoard}${boards && boards > 1 ? ` si vous en fabriquez ${boards}` : ""}${atScale ? `, ou environ ${atScale.perBoard} chacune si vous en fabriquez ${atScale.boards.toLocaleString("fr-CA")}` : ""} ; l'expédition, les droits et l'assemblage s'ajoutent.` : "",
      live ? "Les prix et les stocks viennent en direct des fournisseurs de composants et changent chaque jour." : "Ce sont des prix d'exemple inventés : aucun fournisseur de composants n'était connecté quand ceci a été fait.",
      c.warnings ? `${fn(c.warnings, "composant a", "composants ont")} une remarque (par exemple presque en rupture ou en fin de vie).` : ""].filter(Boolean),
    todo: missing || c.errors ? "Rien de votre côté : l'étape essaie d'autres fournisseurs ou des composants semblables au prochain essai."
      : "Vérifiez les prix de nouveau juste avant de commander ; rien d'autre n'est nécessaire." };
  return { level,
    headline: missing ? `${c.sourced} of ${c.lines} parts were found in stock; ${missing} weren't.` : `All ${c.lines} parts were found in stock.`,
    points: [perBoard ? `The parts for one board cost about ${perBoard}${boards && boards > 1 ? ` when you build ${boards}` : ""}${atScale ? `, or about ${atScale.perBoard} each when you build ${atScale.boards.toLocaleString("en-US")}` : ""}; shipping, duty and assembly come on top.` : "",
      live ? "Prices and stock are live from the parts suppliers and change daily." : "These are made-up example prices: no parts supplier was connected when this was made.",
      c.warnings ? `${nv(c.warnings, "part")} a note (for example, nearly out of stock or being discontinued).` : ""].filter(Boolean),
    todo: missing || c.errors ? "Nothing yourself: the step tries other suppliers or similar parts when it runs again."
      : "Check prices again just before you order; nothing else is needed." };
}

export function fitSummary(ok: boolean, collisions: number, problems: number, warnings: number, checked: number, total: number, size: string, L: Locale = "en"): Summary {
  const level: Level = !ok || collisions || problems ? "fix" : warnings || checked < total ? "look" : "good";
  if (L === "fr") return { level,
    headline: ok && !collisions ? "Tout tient dans le boîtier." : `Les composants ne tiennent pas encore${collisions ? ` : ${fn(collisions, "composant touche", "composants touchent")} le boîtier` : ""}.`,
    points: [`Le boîtier mesure ${size} à l'extérieur.`,
      `${checked} composants sur ${total} ont été vérifiés avec leur forme 3D${checked < total ? " ; les autres n'ont pas encore de forme" : ""}.`,
      problems ? `${fn(problems, "problème")} à corriger (listés ci-dessous).` : "",
      warnings ? `${fn(warnings, "remarque")} à lire (listées ci-dessous).` : ""].filter(Boolean),
    todo: !ok || collisions || problems ? "Rien de votre côté : l'agent de conception ajuste le boîtier au prochain essai de l'étape."
      : "Faites tourner la vue 3D pour voir l'assemblage. Si la taille ou la forme ne vous convient pas, dites-le dans la discussion." };
  return { level,
    headline: ok && !collisions ? "Everything fits inside the casing." : `The parts don't fit yet${collisions ? `: ${n(collisions, "part")} touch the casing` : ""}.`,
    points: [`The casing is ${size} on the outside.`,
      `${checked} of ${total} parts were checked against their 3D shapes${checked < total ? "; the rest have no shape yet" : ""}.`,
      problems ? `${n(problems, "problem")} to fix (listed below).` : "",
      warnings ? `${n(warnings, "note")} worth reading (listed below).` : ""].filter(Boolean),
    todo: !ok || collisions || problems ? "Nothing yourself: the design agent adjusts the casing when the step runs again."
      : "Turn the 3D view to see how it goes together. If the size or shape isn't what you want, say so in the chat." };
}

export function evidenceSummary(c: Record<string, number>, L: Locale = "en"): Summary {
  const unv = c.unverified ?? 0, part = c.partial ?? 0;
  const level: Level = unv ? "look" : part ? "look" : "good";
  if (L === "fr") return { level,
    headline: unv ? `${fn(unv, "composant n'a", "composants n'ont")} pas pu être confirmé${fs(unv, "", "s")} avec une fiche technique.` : "Les composants choisis correspondent à leurs fiches techniques.",
    points: [`${c.verified ?? 0} confirmé(s), ${part} en partie, ${unv} non confirmé(s), ${c.generic ?? 0} composant(s) standard (résistances et autres) sans fiche technique nécessaire.`,
      "Confirmé veut dire que la fiche technique du fabricant a été téléchargée et que le numéro de pièce et les caractéristiques dont dépend la conception y ont été trouvés."],
    todo: unv ? "Si vous avez la fiche technique d'un composant non confirmé, ajoutez-la dans Données : le prochain essai l'utilisera." : "Rien." };
  return { level,
    headline: unv ? `${n(unv, "part")} couldn't be confirmed against a datasheet.` : "The chosen parts match their datasheets.",
    points: [`${c.verified ?? 0} confirmed, ${part} partly confirmed, ${unv} not confirmed, ${c.generic ?? 0} standard parts (resistors and the like) that need no datasheet.`,
      "Confirmed means the maker's datasheet was downloaded and the part number and the ratings the design relies on were found in it."],
    todo: unv ? "If you have the datasheet for a part that wasn't confirmed, add it on Inputs: the next try uses it." : "Nothing." };
}

export function powerSummary(errors: number, warnings: number, runtime: { hours: number | null; label: string }[], days: number | null, L: Locale = "en"): Summary {
  const best = runtime.filter((r) => r.hours !== null);
  const level: Level = errors ? "fix" : warnings ? "look" : "good";
  const h = (r: { hours: number | null }) => Math.round(r.hours! * 10) / 10;
  if (L === "fr") return { level,
    headline: errors ? `La conception de l'alimentation a ${fn(errors, "problème")} à corriger.` : "La conception de l'alimentation fonctionne sur papier.",
    points: [errors ? "Quelque chose consommerait plus que ce qui peut être fourni, ou chaufferait trop (listé ci-dessous)." : "Chaque composant reçoit la tension dont il a besoin, rien n'est surchargé et rien ne chauffe trop, même avec une batterie faible par temps chaud.",
      best.length ? `Sur une charge de batterie : ${best.map((r) => `environ ${h(r)} heures en mode ${r.label.toLowerCase()}`).join(", ")}${days ? `, ou environ ${days} jour${fs(days, "", "s")} d'usage normal` : ""}.` : "",
      warnings ? `${fn(warnings, "remarque")} à lire (listées ci-dessous).` : ""].filter(Boolean),
    todo: errors ? "Rien de votre côté : l'agent de conception les corrige au prochain essai de l'étape." : "Si l'autonomie ne suffit pas, dites-le dans la discussion : une plus grosse batterie ou des composants moins gourmands peuvent être choisis." };
  return { level,
    headline: errors ? `The power design has ${n(errors, "problem")} to fix.` : "The power design works on paper.",
    points: [errors ? "Something would draw more than it can supply, or run too hot (listed below)." : "Every part gets the voltage it needs, nothing is overloaded, and nothing runs too hot, even with a low battery on a hot day.",
      best.length ? `On one battery charge: ${best.map((r) => `about ${h(r)} hours ${r.label.toLowerCase()}`).join(", ")}${days ? `, or about ${days} day${days === 1 ? "" : "s"} of normal use` : ""}.` : "",
      warnings ? `${n(warnings, "note")} worth reading (listed below).` : ""].filter(Boolean),
    todo: errors ? "Nothing yourself: the design agent fixes these when the step runs again." : "If the battery life isn't enough, say so in the chat: a bigger battery or lower-power parts can be chosen." };
}
