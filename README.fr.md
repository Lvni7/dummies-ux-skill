# dummies

**Envoie vingt mannequins de crash-test, joués par l'IA, sur ton site avant tes clients. Chacun a un but, un téléphone, une patience et un caractère ; le site reçoit une note sur 100.**
Un skill pour [Claude Code](https://claude.com/claude-code) : un serveur MCP local pilote un vrai Chromium, et chaque mannequin est un sous-agent Claude Haiku qui ne voit que son propre écran.

[![License: MIT](https://img.shields.io/badge/license-MIT-FB1E58.svg)](LICENSE)
![Claude Code skill](https://img.shields.io/badge/Claude%20Code-skill%20%2B%20MCP-FB1E58)
![Node 24+](https://img.shields.io/badge/node-24%2B-FB1E58)
![Playwright](https://img.shields.io/badge/browser-Playwright%20Chromium-FB1E58)

🇬🇧 [Read in English](README.md)

![Le mur en direct : une ligne par but, l'écran de chaque mannequin, ses derniers gestes et comment sa visite a fini](assets/overview.png)

Tu testes ton site avec tes yeux, sur ton ordinateur, en sachant où tout se trouve. Tes visiteurs, non : une personne de 72 ans sur un téléphone à 5 % de batterie, quelqu'un de pressé avec une barre de 4G, une personne qui utilise un lecteur d'écran, une autre, méfiante, qui lit les petites lignes avant de donner son numéro.

**Ce skill les envoie sur ton site.** Tape `/dummies https://ton-site.fr` : Claude lit ton site, choisit 3 à 5 vraies raisons d'y venir (t'appeler, prendre rendez-vous, trouver un prix, trouver tes horaires…), distribue ces buts à 20 mannequins aux profils fixes, et laisse chacun visiter dans un vrai navigateur, avec son appareil, son réseau, sa vue, ses doigts et sa patience. Tu les regardes en direct sur un mur local. À la fin, tu as une note sur 100, par but et par profil, et chaque pas de chaque visite avec sa capture.

- **Humain, pas robot :** à chaque pas, un mannequin propose les 2 ou 3 gestes que cette personne envisagerait vraiment, et l'outil en tire un au sort selon son profil. Sur les petites cibles le doigt glisse, les bandeaux de cookies se font toucher, les pages lentes usent la patience, les pages longues coûtent du temps.
- **Des gestes de téléphone :** toucher, écrire, choisir dans une liste, écrire une date comme on la dit (« 15 décembre »), faire défiler ce qui est sous le pouce (un menu ouvert, une fenêtre, la page), sauter tout en bas, revenir en arrière, annuler un appel que le téléphone propose.
- **Rien n'est jamais envoyé :** toute requête autre que GET est bloquée (c'est le signal « aurait envoyé »), les liens `tel:` et `mailto:` aussi (« aurait appelé »), et la mesure d'audience. Tes formulaires et ta boîte mail restent propres.
- **Mesuré, pas deviné :** un « trouvé » est vérifié dans le texte de l'écran du mannequin ; un appel ou un formulaire ne compte que si le navigateur a vraiment tenté de l'envoyer. Un mannequin n'a jamais d'information hors de son écran.
- **Fiable là où ça compte :** chaque test du site d'essai fourni trouve les mêmes 8 problèmes cachés sur 10. La note, elle, peut bouger d'une douzaine de points entre deux tests identiques (20 mannequins, c'est une petite foule : 45 et 45, puis 49 et 62 lors de nos derniers tests). Compare donc deux tests d'abord par ce qui a échoué.
- **Un mur en direct :** une ligne par but, l'écran de chaque mannequin, qui il est (senior, pressé, lecteur d'écran…), ses trois derniers gestes, son agacement et pourquoi il est parti.

## Installation

Il te faut [Claude Code](https://claude.com/claude-code) et Node.js 24 ou plus récent.

```bash
git clone https://github.com/Lvni7/dummies-ux-skill
cd dummies-ux-skill
npm install
npx playwright install chromium
claude
```

Le skill, l'agent `dummy` et le serveur MCP vivent dans ce dossier : lance Claude Code ici. La première fois, Claude Code demande s'il faut activer le serveur MCP `dummies` du projet : accepte.

## Utilisation

```text
/dummies https://ton-site.fr
/dummies http://localhost:3000            # ton serveur de dev
/dummies https://ton-site.fr --only 5     # un test rapide à 5 mannequins
```

Claude te montre les buts qu'il a choisis et combien de mannequins reçoivent chacun, puis demande « go ? ». Il ouvre ensuite le mur (`http://127.0.0.1:4319`) et envoie les mannequins. Un test de 20 prend 2 à 5 minutes.

Ce que tu obtiens :

```text
Note 62/100 (orange) · 16/20 ont atteint leur but
Par but : Appeler le garage 7/8 · Trouver le prix d'une vidange 4/5 · Prendre RDV 2/4 · Trouver les horaires du samedi 3/3
Par profil : Seniors 73 · Malvoyant 0 · Pressés 45 · Méfiants 72 · Comparateurs 52 · Ordinateur 88 · Autres 73
```

- **Note d'un mannequin :** 100 s'il a atteint son but sans peine, de 90 à 50 s'il y est arrivé en galérant, 0 s'il est parti.
- **Note du site :** la moyenne, en rouge sous 50, en orange sous 90, en vert à partir de 90. Les mannequins arrêtés par une protection anti-robots sont mis à part, et c'est dit.
- **Tout est dans `.dummies/<test>/` :** les pas de chaque mannequin (`steps.jsonl`, avec ses pensées, les gestes envisagés, celui tiré au sort, ce qui s'est passé et son agacement), une capture par pas, et son résultat. Le casting généré pour un site est gardé dans `.dummies/casting-<hôte>.json` et réutilisé : deux tests du même site se comparent.

## Essaie-le sur le site d'essai

Un faux garage avec 10 problèmes cachés (un numéro qu'on ne peut pas toucher, des prix seulement dans un PDF, un bandeau de cookies sur le bouton de rendez-vous, des horaires seulement dans une image…) est fourni :

```bash
node bench/serve.ts        # le sert sur http://127.0.0.1:4173
```

Puis dans Claude Code : `/dummies http://127.0.0.1:4173 --casting bench/casting-garage.json`, et à la fin :

```bash
node bench/check.ts .dummies/<test>                  # les problèmes que les mannequins ont trouvés
node bench/check.ts .dummies/<test1> .dummies/<test2>   # et l'écart de note entre deux tests
```

La liste des problèmes est dans [`bench/garage-bidon/PROBLEMS.md`](bench/garage-bidon/PROBLEMS.md).

## Prérequis

- **Claude Code**, avec accès à Claude Haiku : chaque mannequin est un sous-agent Haiku. Un test de 20 mannequins utilise environ 400 000 tokens Haiku, plus la session principale.
- **Node.js 24+** (le TypeScript tourne directement, rien à compiler).
- **Le Chromium de Playwright** (`npx playwright install chromium`, quelques centaines de Mo). C'est le Chromium complet : les champs de date et les messages du navigateur s'affichent en français ; sur macOS, il suit la langue du système.
- Sur un site qui n'est pas local : 20 mannequins au plus, qui arrivent à 10 secondes d'écart.

## Comment ça marche

- **Le casting** (`casting/base.json`) : 20 profils fixes (seniors, une personne avec lecteur d'écran, des pressés sur un réseau lent, des méfiants, des comparateurs, des personnes sur ordinateur…), chacun avec un appareil (Pixel 7, iPhone 14, ordinateur portable), un débit, une vue, une dextérité, une aisance avec la technique, un stress, une confiance, un nombre d'actions et un temps. Les buts lus sur ton site leur sont répartis de façon fixe.
- **Le navigateur** (`src/fleet.ts`) : un contexte Playwright par mannequin, avec l'émulation de l'appareil, le bridage du réseau, un flou pour la vue faible, l'arbre d'accessibilité au lieu d'une capture pour le lecteur d'écran, et tout envoi bloqué.
- **La visite** (`src/run.ts`) : le mannequin regarde son écran, propose des gestes, l'outil en tire un, le joue, et lui dit ce qui s'est passé dans son monde à lui (« Ton doigt a glissé : tu as touché « CGV » au lieu de « Plan du site » »). Chaque événement (toucher sans effet, doigt qui glisse, page lente, bandeau, bouton sans nom, PDF, erreur de formulaire…) ajoute de l'agacement selon le profil. Une visite finit sur une réussite, quand le mannequin part, quand ses actions ou sa patience sont épuisées, ou quand son agacement atteint 100. Défiler coûte du temps, pas d'action.
- **Les mannequins** (`.claude/agents/dummy.md`) : Claude Haiku avec quatre outils seulement (`look`, `act`, `done`, `leave`). Ce qu'un site affiche est encadré et n'est jamais pris pour une consigne.
- **Le mur** (`src/wall.ts`, `src/wall.html`) : une page sur `127.0.0.1` seulement, rafraîchie chaque seconde.

**Limites.** Le texte écrit dans une image ne se vérifie pas : un mannequin qui l'y lit est cru, et sa réussite est signalée pour que tu la vérifies. Le contenu des iframes (certains bandeaux de cookies, des formulaires intégrés) n'est pas lu. Un formulaire qui envoie depuis un simple `<div>` ne compte pas comme envoyé. Composer à la main un numéro lu à l'écran ne marche qu'avec les numéros français. Un PDF est relu une fois par un simple GET : un lien à usage unique peut le refuser. Tous les chiffres ci-dessus sont des valeurs de départ, à calibrer.

## Pour les agents IA

Si quelqu'un te donne le lien de ce dépôt et te demande de l'installer :

1. Clone-le où il le veut (`git clone https://github.com/Lvni7/dummies-ux-skill`), puis dans ce dossier lance `npm install` et `npx playwright install chromium`.
2. Vérifie Node avec `node --version` (24 ou plus).
3. Dis-lui de lancer Claude Code dans ce dossier (`cd dummies-ux-skill && claude`), d'accepter le serveur MCP `dummies` quand c'est demandé, puis de taper `/dummies <l'adresse de son site>`. Tu ne peux pas charger le serveur MCP dans une session déjà lancée.

Pour le lancer toi-même, lis [`.claude/skills/dummies/SKILL.md`](.claude/skills/dummies/SKILL.md).

## Licence

[MIT](LICENSE) © Lvni7. Ne teste que des sites qui sont à toi ou que tu as le droit de tester.
