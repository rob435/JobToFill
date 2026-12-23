/* JobToFill — one pass over the questions a page leaves unanswered. A run can include
 * several frames, model requests, reused answers and a follow-up pass. Check the original
 * context again at each point that can send, write or remember an answer.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  /** `aboutHere(tab, profile)`: what the prompts' facts may say of this very application (lib/employer.js toTell). */
  function create({
    api,
    callFrames,
    readTrail,
    jobFor,
    hostOf,
    humanApplication,
    aiAllowedForKind,
    aiConsent,
    aboutHere,
  }) {
    const { application, store, profileEdits, answers, util, ai: llm, doctext } = JTF;
    const route = (url) => application.pageUrl(url) || url;

    // Deliberate 'Answer with AI' can run with automatic answers switched off. It is
    // a change during this run that cancels the work, including revoking one category.
    async function validateRun(tabId, ctx, source) {
      const { signal } = ctx.controller;
      signal.throwIfAborted();
      const [{ profile, settings }, tab, kit] = await Promise.all([
        store.getActive(),
        api.tabs.get(tabId).catch(() => null),
        ctx.answerNotes === undefined ? null : store.getKit(ctx.profile.id),
      ]);
      signal.throwIfAborted();
      const original = source || ctx;
      const url = route(source ? source.url : ctx.tab.url);
      if (!url || !tab || route(tab.url) !== url || (tab.pendingUrl && route(tab.pendingUrl) !== url))
        throw new Error('The application page changed. Fill again on the new page.');
      if (!profileEdits.same(profile, original.profile) || (kit && (kit.answerNotes || '') !== ctx.answerNotes))
        throw new Error('The active profile changed. Fill again with the updated profile.');
      const allowed = store.aiSensitiveSettings(original.settings);
      const now = store.aiSensitiveSettings(settings);
      if (
        (original.settings.aiAnswers !== false && settings.aiAnswers === false) ||
        Object.keys(allowed).some((k) => allowed[k] && !now[k]) ||
        !aiAllowedForKind(ctx.formKind, settings, ctx.anyForm).ok
      )
        throw new Error('AI permissions changed in Settings. Fill again to use the current choices.');
    }

    /** The text of the profile's CV, read once per file and kept with the cover letter material. */
    async function cvTextFor(profile, kit) {
      const doc = await store.getDoc(profile.id, 'resume');
      if (!doc) return '';
      if (kit.cv && kit.cv.updatedAt === doc.updatedAt && kit.cv.name === doc.name) return kit.cv.text || '';
      try {
        const out = await doctext.fromDataUrl(doc.dataUrl, { type: doc.type, name: doc.name });
        await store.saveKit(profile.id, { cv: { name: doc.name, updatedAt: doc.updatedAt, text: out.text } });
        return out.text;
      } catch (err) {
        await store.saveKit(profile.id, {
          cv: { name: doc.name, updatedAt: doc.updatedAt, text: '', error: err.message },
        });
        return '';
      }
    }

    /**
     * One round of AI answers: reuse what this application already has, write the rest, put them into the form,
     * save the new ones. `pending`: the frames' reports, each with its frameId. Returns what was answered.
     */
    // tabId -> { url, keys: Map(question key -> why) }: the questions the model declined on this page, so a fill JobToFill
    // makes itself there (Quick apply's second) doesn't ask them all again on your key.
    const declined = new Map();

    /** The questions declined before on the page a tab shows now (none once it has moved on). */
    function declinedOn(tabId, url, profileId) {
      const kept = declined.get(tabId);
      if (kept && kept.url === url && kept.profileId === profileId) return kept.keys;
      const keys = new Map();
      declined.set(tabId, { url, profileId, keys });
      return keys;
    }

    /**
     * What a question no answer went into leaves you: `asIs`, nothing, as a tick box alone that the page doesn't ask
     * for says no as it stands (Jane Street's “I don't have a school email.”), once the AI has read it (`unread`: its
     * reply failed); `optional`, yours if you like.
     */
    const leftOf = (it, { withheld, unread } = {}) => {
      const optional = !!it && !!it.optional;
      return { optional, asIs: optional && it.kind === 'checkbox' && !withheld && !unread };
    };

    async function answerRound(tabId, pending, ctx) {
      const { profile, settings, config, controller, report, tab } = ctx;
      const formKind = ctx.formKind || 'job';
      // Ids are per frame: the model gets them unique.
      const items = pending.map((p) => ({ ...p, id: `${p.frameId}:${p.id}` }));
      if (!aiAllowedForKind(formKind, settings, ctx.anyForm).ok)
        return { keys: items.map((it) => answers.askedKey(it)), answered: 0, filled: 0, items: [], skipped: [] };
      const personal = () => ({
        keys: items.map((it) => answers.askedKey(it)),
        answered: 0,
        filled: 0,
        items: [],
        skipped: items.map((it) => ({
          question: it.question,
          reason: util.NO_AI_REASON,
          withheld: 'human',
          ...leftOf(it, { withheld: 'human' }),
        })),
      });
      await validateRun(tabId, ctx);
      if (formKind === 'job' && (await humanApplication(tabId))) return personal();
      const byId = new Map(items.map((it) => [it.id, it]));
      const kit = await store.getKit(profile.id);
      ctx.answerNotes = kit.answerNotes || '';
      // The candidate's own rules for answers: the answer guidance in settings and the profile's extra details.
      const guidance = [kit.answerNotes, profile.extraDetails]
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .join('\n\n');
      // The kinds of sensitive question the person lets the AI answer too (Settings › Cover letters & AI): none unless
      // switched on.
      const allow = store.aiSensitiveSettings(settings);
      const trail = await readTrail(tabId);
      const saved = await store.answersFor({ profileId: profile.id, tabId, url: tab.url, pageTitle: tab.title, trail });
      // An answer saved for this application stands in only for a question the AI may still be asked: never for a
      // declaration or a legal question it is kept from now (a setting switched off since, guidance taken out).
      // A question the page turned an answer down for is asked afresh, never answered again from memory.
      const fresh = items.filter((it) => !it.pageError && !it.overwrite);
      const reused = answers
        .reuse(fresh, saved)
        .reused.filter((a) => !answers.withheld(byId.get(a.id), guidance, allow));
      const taken = new Set(reused.map((a) => a.id));
      // What the model declined a moment ago on this page it would decline again: a fill JobToFill makes itself doesn't
      // ask a second time (one the person presses, or "Answer with AI", does).
      const before = declinedOn(tabId, tab.url, profile.id);
      const again = ctx.again ? items.filter((it) => !taken.has(it.id) && before.has(answers.askedKey(it))) : [];
      for (const it of again) taken.add(it.id);
      const rest = items.filter((it) => !taken.has(it.id));
      let written = { answers: [], skipped: [], calls: 0 };
      if (rest.length) {
        if (!ctx.job) {
          if (formKind === 'job') {
            report({ stage: 'job' });
            ctx.job = (await jobFor(tabId).catch(() => null)) || {};
          } else {
            ctx.job = { company: '', title: (tab && tab.title) || '', url: (tab && tab.url) || '' };
          }
        }
        const read = formKind === 'job' && !ctx.anyForm ? { job: ctx.job.source || { quality: 'none' } } : {};
        report({ stage: 'writing', company: ctx.job.company || '', ...read });
        if (formKind === 'job' && util.applicationDisallowsAi(ctx.job.description)) return personal();
        const [cvText, bank, here] = await Promise.all([
          cvTextFor(profile, kit),
          store.answerBank(profile.id),
          formKind === 'job' && !ctx.anyForm && aboutHere ? aboutHere(tab, profile).catch(() => null) : null,
        ]);
        // The batches run side by side: the card gets one line for what they are all doing (`run.doing`).
        const watched = llm.watch(config, (doing) => report({ doing }));
        const chat = async (messages, options) => {
          // Check the current page before every provider call, including repairs and factual audits.
          await validateRun(tabId, ctx);
          if (!(await aiConsent())) throw new Error('AI permission was withdrawn.');
          if (formKind === 'job' && (await humanApplication(tabId))) throw new Error(util.NO_AI_REASON);
          controller.signal.throwIfAborted();
          ctx.heard?.();
          const r = await watched((tell) =>
            llm.chat(config, {
              messages,
              ...options,
              signal: controller.signal,
              onProgress: (p) => (ctx.heard?.(), tell(p)),
            }),
          );
          ctx.heard?.();
          if (r.usage && typeof r.usage.cost === 'number') ctx.cost = (ctx.cost || 0) + r.usage.cost;
          // Another model or provider answered instead: the card says which, and why.
          if (r.fallback) report({ fallback: r.fallback });
          return r;
        };
        const runAnswers = typeof answers.answerBatch === 'function' ? answers.answerBatch : answers.answer;
        written = await runAnswers(
          chat,
          {
            profile,
            kit,
            cvText,
            job: ctx.job,
            bank,
            guidance,
            allow,
            today: Date.now(),
            formKind,
            anyForm: !!ctx.anyForm,
            settings,
            host: hostOf(tab && tab.url),
            page: { url: (tab && tab.url) || '', title: (tab && tab.title) || '' },
            ...(here ? { here } : {}),
          },
          rest,
          {
            signal: controller.signal,
            onProgress: (stage) => report({ stage }),
          },
        );
      }
      // A cached response can race navigation and profile changes just like a slow model response.
      await validateRun(tabId, ctx);
      if ((written.answers.length || reused.length) && formKind === 'job' && (await humanApplication(tabId)))
        return personal();
      controller.signal.throwIfAborted();
      report({ stage: 'filling' });
      const all = [...reused, ...written.answers];
      const frameOf = (id) => id.split(':')[0];
      const localId = (id) => id.split(':').slice(1).join(':');
      const status = new Map();
      let filled = 0;
      for (const frameId of [...new Set(all.map((a) => frameOf(a.id)))]) {
        const list = all
          .filter((a) => frameOf(a.id) === frameId)
          .map((a) => {
            const it = byId.get(a.id);
            const out = { ...a, id: localId(a.id), question: it.question, key: answers.askedKey(it) };
            // A fix: it may take the place of the answer JobToFill put there, and the field then waits for the page.
            if (it.said != null)
              Object.assign(out, { overwrite: !!it.overwrite, said: it.said, pageError: it.pageError });
            return out;
          });
        await validateRun(tabId, ctx);
        const out = await callFrames(tabId, 'applyAnswers', [list, { settings }], [Number(frameId)]).catch(() => []);
        for (const f of out) {
          filled += f.filled || 0;
          for (const r of f.results || []) status.set(`${frameId}:${r.id}`, r.status);
        }
      }
      // A field edited while we waited, or a doubtful claim awaiting review, is no source for a later application.
      const kept = written.answers.filter(
        (a) => status.get(a.id) === 'filled' && !a.warnings.some((w) => /^check this is true/i.test(w)),
      );
      if (kept.length) {
        await validateRun(tabId, ctx);
        await store.saveAnswers(
          {
            profileId: profile.id,
            url: tab.url,
            pageTitle: tab.title,
            host: hostOf(tab.url),
            tabId,
            company: ctx.job.company || '',
            role: ctx.job.title || '',
            items: kept.map((a) => {
              const it = byId.get(a.id);
              return {
                key: answers.askedKey(it),
                question: it.question,
                kind: a.kind,
                value: a.value,
                basis: a.basis,
                warnings: a.warnings,
                ...(a.evidence ? { evidence: a.evidence } : {}),
              };
            }),
          },
          trail,
        );
      }
      return {
        keys: items.map((it) => answers.askedKey(it)),
        answered: all.length,
        filled,
        items: all.map((a) => ({
          id: a.id,
          question: byId.get(a.id).question,
          about: answers.category(byId.get(a.id)) || '',
          type: byId.get(a.id).type || '',
          value: a.value,
          basis: a.basis,
          warnings: a.warnings || [],
          evidence: a.evidence || [],
          reused: !!a.reused,
          filled: status.get(a.id) === 'filled',
        })),
        skipped: [
          ...written.skipped.map((x) => {
            const it = byId.get(x.id);
            // Kept back by a setting is no answer of the model's: asked again as soon as the setting allows.
            if (it && !x.withheld) before.set(answers.askedKey(it), x.reason);
            return {
              question: (it || {}).question || '',
              reason: x.reason,
              withheld: x.withheld || null,
              ...leftOf(it, x),
            };
          }),
          ...again.map((it) => ({
            question: it.question,
            reason: before.get(answers.askedKey(it)),
            withheld: null,
            ...leftOf(it),
          })),
        ],
      };
    }

    return { validateRun, answerRound, cvTextFor, forgetDeclines: (tabId) => declined.delete(tabId) };
  }
  JTF.answerSession = { create };
})(globalThis);
