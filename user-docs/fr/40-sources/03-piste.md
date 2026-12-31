---
title: "PISTE"
level: reference
tags: [sources, piste, quota, sandbox, production]
summary: "Comprenez ce qu'est PISTE, en quoi le bac à sable et la production diffèrent, pourquoi une seule application sert les deux sources, comment se comporte le quota de chaque source, et comment Vigueur gère les nouvelles tentatives et les délais."
updated: 2026-12-31
---

# PISTE

PISTE est la passerelle d'API du gouvernement français, à l'adresse piste.gouv.fr. Légifrance et
Judilibre sont tous deux publiés par son intermédiaire. Vigueur envoie chaque requête à PISTE et nulle
part ailleurs, avec votre propre compte PISTE gratuit. Voir [Créer votre compte PISTE](../10-setup/01-piste-account.md)
pour en obtenir un.

## Comment fonctionne l'accès

1. Vous créez une **application** sur PISTE. Elle a un **identifiant client** (*client ID*) et un
   **secret client** (*client secret*).
2. Vous abonnez l'application aux deux API, **Légifrance** et **JUDILIBRE** : vous acceptez leurs
   conditions sur la page de consentement, puis vous appliquez la modification à l'application.
3. Vigueur échange l'identifiant client et le secret client contre un jeton d'accès temporaire (l'échange
   standard « client credentials ») et l'envoie avec chaque requête. Le jeton n'est conservé qu'en mémoire.
   Vigueur le renouvelle une minute avant son expiration, et une fois de plus si PISTE le rejette en
   cours d'utilisation.

**Une seule application sert les deux sources.** Les deux API passent par la même application PISTE et
le même jeton. Si l'application n'est abonnée qu'à une seule API, l'autre répond « accès refusé » et
[`vigueur_status`](../30-tools/vigueur_status.md) l'indique comme `not_enabled`.

## Bac à sable et production

PISTE a deux environnements, chacun avec ses propres adresses et ses propres applications.

| | Bac à sable (*sandbox*) | Production |
|---|---|---|
| Application | PISTE en crée une pour vous automatiquement (nommée SANDBOX) | Toute application que vous créez vous-même |
| Réglage de Vigueur | `PISTE_ENV` `sandbox`. Plugin Claude Code : **PISTE environment** `sandbox`. Fichier groupé pour Claude Desktop : **Production application** désactivé | `PISTE_ENV` `production`. Plugin Claude Code : **PISTE environment** `production`. Fichier groupé pour Claude Desktop : **Production application** activé. La production est la valeur par défaut |

> **L'environnement doit correspondre aux identifiants**
> Les identifiants du bac à sable ne fonctionnent qu'en bac à sable, ceux de production qu'en
> production. Une discordance est signalée comme un rejet des identifiants, exactement comme
> un secret erroné, et `vigueur_status` ne peut pas distinguer les deux. La ligne de démarrage de Vigueur,
> dans ses journaux, indique l'environnement utilisé.

## Chaque API a son propre quota

PISTE limite le nombre de requêtes qu'une application peut envoyer à chaque API. Les limites comptent
chaque requête faite avec les identifiants de votre application, quel que soit le programme qui
l'envoie : Vigueur sur deux ordinateurs, ou Vigueur et un de vos scripts, consomment les mêmes quotas.

Observé en décembre 2026 :

- **Légifrance et Judilibre sont comptés à part.** Une fois la limite du jour de Légifrance atteinte,
  Légifrance a refusé chaque requête et demandé d'attendre la fin de la journée, tandis que Judilibre,
  appelé avec la même application et le même jeton, continuait de répondre.
- **Une journée se termine à minuit UTC** : 1 h à Paris en hiver, 2 h en été. L'attente que donne PISTE
  court jusqu'à cette heure, elle peut donc durer plusieurs heures.
- **Les réponses de Judilibre indiquent ses limites** : environ un million de requêtes par jour, et
  environ 20 par seconde. Les réponses de Légifrance n'indiquent pas ses limites, et Vigueur ne les
  connaît pas.

Ce que cela signifie quand vous utilisez Vigueur :

- Une requête au-delà d'une limite reçoit la réponse HTTP 429. Vigueur nomme ce cas `quota_exceeded` et
  donne l'attente quand PISTE la précise : en secondes sous une minute
  (`PISTE quota reached. Retry in about 30 s.`), sinon en minutes, ou en heures et minutes suivies de
  l'heure UTC où l'attente prend fin (`Retry in about 7 h 49 min (at about 00:00 UTC).`). Une
  attente de plusieurs heures signifie que la limite du jour de cette source est atteinte. L'autre
  source peut encore répondre.
- Pendant une centaine d'appels à environ deux requêtes par seconde (novembre 2026), aucun 429 n'a été
  observé. Une longue série de lectures, comme la pagination dans de nombreuses décisions, consomme un
  quota plus vite.
- `vigueur_status` affiche `quota_exceeded` et l'attente pour une source dont le débit est limité.

## Ce que fait Vigueur quand PISTE échoue

| Situation | Comportement de Vigueur |
|---|---|
| HTTP 429 (quota) | Attend et réessaie une fois quand PISTE demande d'attendre 10 secondes ou moins ; sans délai donné, après une demi-seconde. Si cela échoue de nouveau, vous recevez la réponse de quota. Un délai plus long, comme celui qui court jusqu'à la fin de la journée, n'est pas attendu : un nouvel essai serait refusé lui aussi, vous recevez donc la réponse de quota tout de suite. |
| HTTP 5xx, erreur réseau ou délai dépassé | Réessaie une fois après une demi-seconde. Si cela échoue de nouveau, vous recevez `PISTE is unavailable or timed out`. |
| La connexion à PISTE (obtenir un jeton) dépasse le délai, ne joint pas PISTE ou reçoit un HTTP 5xx | Réessaie une fois après une demi-seconde. Si cela échoue de nouveau, vous recevez `PISTE is unavailable or timed out`. |
| La connexion à PISTE échoue autrement | Pas de nouvel essai. Une connexion refusée (HTTP 400 ou 401) est signalée comme des identifiants rejetés ; tout autre échec, comme `PISTE is unavailable or timed out`. |
| HTTP 401 (jeton rejeté) | Écarte le jeton, en obtient un nouveau et réessaie une fois. S'il est rejeté de nouveau, vous recevez la réponse d'identifiants rejetés. |
| HTTP 403 | Pas de nouvel essai. Signalé comme un accès refusé : vérifiez que l'application est abonnée à l'API. |
| HTTP 404 | Pas de nouvel essai. Signalé comme introuvable. |
| Autres erreurs client | Pas de nouvel essai. Signalé comme une requête rejetée, avec le message propre à la source quand elle en donne un. |
| Réponse qui n'est pas du JSON valide, de forme inattendue, ou de plus de 64 Mo (non lue) | Pas de nouvel essai. Signalé comme une réponse que Vigueur ne comprend pas. |

**Délais.** Une requête à PISTE attend jusqu'à 10 secondes. Une requête qui lit un texte entier, la
table des matières d'un code ou un journal des modifications attend jusqu'à 30 secondes, car ces
réponses peuvent être volumineuses. Un appel d'outil entier, nouvelle tentative comprise, abandonne
au bout de 45 secondes et dit que la source « did not answer within 45 s ». L'obtention d'un jeton
attend aussi jusqu'à 10 secondes par essai. Les vérifications de `vigueur_status` attendent jusqu'à 8 secondes
chacune et ne sont pas relancées, sauf une fois avec un nouveau jeton après un HTTP 401.

**Rapidité.** Observé en novembre 2026 : Judilibre répondait en général en un dixième de seconde environ
et Légifrance en moins d'une seconde ; lire la table des matières d'un grand code prenait quelques
secondes.

Si vous annulez un appel, Vigueur arrête d'attendre et ne réessaie pas.

## Ce qui est envoyé où

Vigueur envoie votre identifiant client et votre secret client au service de jetons de PISTE, et vos mots de
recherche, identifiants et dates aux API de Légifrance et de Judilibre. Rien ne part vers un autre
service. Vigueur n'écrit rien sur le disque. Voir [Confidentialité et données](../00-intro/04-privacy-and-your-data.md).

## Voir aussi

- [`vigueur_status`](../30-tools/vigueur_status.md) : vérifier les identifiants et les sources qui répondent.
- [Créer votre compte PISTE](../10-setup/01-piste-account.md)
- [Dépannage et FAQ](../00-intro/05-troubleshooting.md)
- [Légifrance](01-legifrance.md)
- [Judilibre](02-judilibre.md)
