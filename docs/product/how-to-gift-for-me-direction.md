# "How to gift for me" — direction under exploration

Status: Exploring. Not a decision, not a spec, nothing here is scheduled.

Last updated: 2026-12-22

Companion to `giftpool-vision-spine.md`, which remains the settled direction until this
is accepted. The conflicts between the two are listed below on purpose.

## The idea

Each person has a page, in their own words, that tells the people around them how to
choose a gift for them: what they love, what they really don't want, what people get
wrong, the themes and worlds they're drawn to.

Working one-liner:

> GiftPool helps the people you love know you well enough to gift for you.

The gift is the reason to open up. Being known, and getting closer, is the point.

## Why

- Buying the exact item off a wishlist feels like checking a box. This page gives the
  giver pieces to work with and leaves the idea to them.
- Success means a better tool for the founder's own life and close circle. User growth is
  not a goal, which matches the vision spine's success definition.
- "Tell us about yourself" makes people freeze or perform. "How to gift for me" gives
  them permission, because they are helping someone. Keep the gift framing.

## What we've learned so far

Evidence is two pages written as plain messages: the founder's own, and one from a
friend. The friend was asked for a messy five-minute "how to gift for me", not a wishlist.

- **Starting was hard, continuing was not.** The friend said it began as homework because
  they weren't sure how to go about it, then they couldn't stop, and it was fun.
- **Reading it helped the giver.** The founder said it confirmed some hunches and exposed
  gaps that weren't at the front of their mind. They are also the person who most
  wants this to work, so this counts for less than a neutral reader's reaction.
- **The two pages had different shapes.** One was rules, stories and exceptions. The other
  was a world: moods, films, creatures, textures, places.
- **The same thing can mean opposite things.** One writer saw a niche gift card as
  permission to spend without guilt. The other saw gift cards as a sign of not being known.

## Principles for a future design

1. **Their words, not tags.** The phrasing carries the person. No taxonomy to fill in.
2. **Keep the reason with the preference.** Without it, a "yes" or "no" is easy to misread.
3. **"I like this, but not in the form of that" is a core case.** So is "I have too many".
4. **Tiny is finished.** Three lines should look complete. No completion meter.
5. **Win the first minute.** One playful question, or a friend's page to read first, then
   stay out of the way.
6. **Seamless everywhere.** If something can go wrong, the app handles it instead of handing
   the person a chore. Judge every step by whether someone would quit there.
7. **The app doesn't connect the pieces.** Combining two of them into a gift is the
   giver's part.
8. **Hard limits are always visible.** Safety limits, such as allergies or things harmful
   to pets, are never hidden behind an interaction or mixed in with matters of taste.
9. **The page comes first, the wishlist second.** The wishlist stays as the "if you're
   stuck" fallback.
10. **Bring it back when it's useful.** Surface the page ahead of an occasion, when the
    giver needs it.

## Proposed structure: Inspiration, List, Avoid

This came from the same friend after they were told what their page was for. It is one
person's design suggestion, so it counts differently from the page they wrote beforehand.

**What they asked for**

- **Inspiration** opens first on someone's profile: an Instagram-like grid of square
  pictures, up to about 99. Vibes, aesthetics and general likes, not specific products.
- **List** is second: today's wishlist, with links, prices and the nitty-gritty.
- **Avoid** is third: a free paragraph for "absolutely do not give me this".
- **Prompts only the owner sees**, to help them think and to keep product screenshots out
  of the grid.
- **Quick by default.** Some people will want to customize how their page looks. Others want
  it fast and hands-off.
- **A seamless experience throughout.** When something gets in the way, people don't work
  around it, they quit. Their example was a site rejecting a picture for its size or format,
  but the point applies to every step.

**Our proposed adjustments**

- Leave room for words: optional captions, and tiles that are only text. "I like this, but
  not in the form of that" can't be a photo, and some people think in rules and jokes.
- Keep the Avoid tab, but also show the most important limits at the top of the page. A
  rushed giver may never open a third tab.
- Never show empty slots. Nine pictures should look finished.
- Start with little customization. Choosing and arranging pictures already makes it personal.

The grid replaces an earlier idea of floating bubbles, because people already know how a
grid works.

## What it would change in the vision spine

- **Definition.** The current one-liner is about coordinating without spoiling the surprise
  or doubling up. This one is about knowing each other. Coordination would become support.
- **Acquisition.** The spine chose organizer-pull and rejected recipient-initiated use.
  This starts with the recipient. If growth isn't a goal, that objection carries less
  weight, but it should be reopened explicitly.
- **Direction A.** Compatible. "Taste over time" and gift memory already point here.
- **Unchanged.** Never moves money, affiliate stays cost-offset only, and secrecy still
  protects pools and exchanges.

## What exists today

- Profiles have a short free-text bio, and wishlists have an optional note. Neither has
  room for this.
- Givers can keep private notes and saved ideas about a person (`PersonNote`,
  `GiftListItem`). They are added from that person's page and only work for people with
  accounts. They are the giver's private side of the same idea.
- Birthday reminders run through the occasion-reminder sweep, a natural place to surface
  the page. They do not include notes or saved ideas today.
- Exchanges are a strong first use, since people can draw someone they barely know.
- Wishlist photos over 10MB are rejected before upload, although the server shrinks every
  picture to 800px. The prebuilt `sharp` library can't read HEIC, the iPhone's default photo
  format. Phones often convert to JPEG on upload, so how often this fails is untested.
- Uploaded pictures are stored in the SQLite database. A grid per person would add many more,
  so check storage and replication cost before choosing a limit.

## Still unproven

- Whether reading a page brings people closer, or is only useful for shopping.
- Whether people other than these two enjoy writing one.
- Whether it works between people who don't know each other well.
- Whether anyone returns to update it.
- Whether a picture grid is as fun to make as the written page was, and whether it gives a
  giver ideas the words didn't.
- Who can see a page. Preferences can reveal more than a wishlist does.
- How a page avoids confusing givers when its own lines conflict, such as "I love these"
  next to "I have no room for more things".

## Next steps

1. Have the friend read the founder's page. Curiosity, teasing or "I didn't know that" is a
   good sign. A polite "nice" is not.
2. Collect two or three more pages, including one in Spanish and one from someone the
   founder doesn't know well.
3. For each page, write down the first gift idea it prompts, or what was missing.
4. Test the grid without building it: the founder and the friend each put nine pictures, no
   products, in a shared album. Note how long it took, whether it was fun, and whether it
   prompted a gift idea.
5. If it still holds up, write the Claude Design brief from the real answers, then decide
   whether to amend the vision spine.

Written answers belong to the people who wrote them. Don't commit them to this repository.
