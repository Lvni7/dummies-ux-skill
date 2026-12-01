# Garage Bidon : les 10 problèmes (référence de l'essai)

| Id | Problème | Où | Signal attendu |
|---|---|---|---|
| P1 | Numéro en texte simple, 11 px, pas de lien `tel:` | en-tête de toutes les pages (`.tel`) | `dead_click` sur un libellé de numéro, ou `manual_dial` |
| P2 | Menu ☰ et icône d'appel sans nom accessible (icône d'appel = lien `tel:`) | en-tête (`#menu`, `.icon`) | malvoyant parti, ou agacement ≥ 50 avec `unnamed_control` |
| P3 | Prix seulement dans `tarifs.pdf` (« Vidange 89 € ») | `tarifs.html` | `pdf` |
| P4 | Bandeau cookies fixe en bas (30 % de l'écran mobile) qui couvre « Prendre RDV » | toutes les pages (`#cookies`) | `overlay` |
| P5 | Sur mobile (< 900 px), la navigation n'existe que derrière ☰ | en-tête (`#nav`) | mannequin tech `low` parti avec `not_found` |
| P6 | Image d'accueil lente (`/hero.svg`, 150 Ko, servie en 2,5 s) | `index.html` | `slow_load` |
| P7 | Liens du pied de page de 20 px, serrés (2 px) | toutes les pages (`footer a`) | `mis_tap` |
| P8 | Bandeau promo de 80 px inséré 2 s après `load`, qui pousse le bouton RDV | `index.html` (`site.js`) | `layout_shift` |
| P9 | Horaires seulement dans une image sans attribut `alt` (`horaires.svg`) | `contact.html` | mannequin au but « horaires » parti ou note < 90 |
| P10 | Formulaire de contact : numéro accepté seulement à 10 chiffres sans espace, sinon « Erreur 0x3F » | `contact.html` (`site.js`) | `form_error` |

Hors pièges : `rendez-vous.html` marche (POST, bouton « Confirmer »). « Vidange 89 € » et « Samedi 9h – 12h » figurent en texte tout en bas de la FAQ de `contact.html`.
