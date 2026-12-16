'use strict';

(() => {
    const get = id => document.getElementById(id);
    const engine = globalThis.skinticSkinEngine;
    const scroller = document.querySelector('.phone-container');
    const arrow = get('scroll-hint-arrow');
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const overlays = [...document.querySelectorAll('.overlay-modal')];
    // The dock occupies its own row below the scrolling content.
    function updateScrollNavigation() {
        const active = document.querySelector('.page-view.active-view');
        const extra = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        const overlayOpen = overlays.some(overlay => getComputedStyle(overlay).display !== 'none');
        const supported = active?.id === 'view-home' || (active?.id === 'view-report' && !get('v2-results').hidden);
        arrow.hidden = !supported || extra <= 2 || overlayOpen;
    }
    arrow.addEventListener('click', () => scroller.scrollBy({
        top: Math.max(1, scroller.clientHeight - 64),
        behavior: reduceMotion.matches ? 'instant' : 'smooth'
    }));
    scroller.addEventListener('scroll', updateScrollNavigation, { passive: true });
    window.addEventListener('resize', updateScrollNavigation);
    const sizes = new ResizeObserver(updateScrollNavigation);
    [scroller, ...document.querySelectorAll('.page-view')].forEach(node => sizes.observe(node));
    const views = new MutationObserver(updateScrollNavigation);
    [...overlays, ...document.querySelectorAll('.page-view')].forEach(node =>
        views.observe(node, { attributes: true, attributeFilter: ['style', 'class'] }));
    views.observe(get('v2-results'), { attributes: true, attributeFilter: ['hidden'] });
    updateScrollNavigation();

    let revision = 0;
    let stream;
    let activeRequest;
    let preparedPhoto;
    let successfulPhoto;
    let retakeAction;
    let openDialog;
    let returnFocus;
    let quizIndex = 0;
    const answers = {};
    let ingredients = '';
    let quizPhoto;

    function setDialog(id) {
        if (!openDialog && id) returnFocus = document.activeElement;
        if (openDialog) openDialog.style.display = 'none';
        openDialog = id ? get(id) : null;
        scroller.inert = Boolean(openDialog);
        if (openDialog) {
            openDialog.style.display = 'flex';
            (openDialog.querySelector('[tabindex="-1"]') ?? openDialog.querySelector('button'))?.focus();
        } else {
            returnFocus?.focus();
            returnFocus = null;
        }
        updateScrollNavigation();
    }

    function stopCamera() {
        stream?.getTracks().forEach(track => track.stop());
        stream = null;
        get('live-video').srcObject = null;
    }

    function clearScan() {
        get('modal-photo-scan').classList.remove('is-scanning');
        get('scanning-photo').removeAttribute('src');
    }

    function cancelAnalysis() {
        revision++;
        activeRequest?.abort();
        activeRequest = null;
        preparedPhoto = null;
        get('photo-preview').removeAttribute('src');
        stopCamera();
        clearScan();
        setDialog(null);
    }

    function showPhotoOutcome(message, success = false, retry = true) {
        get('photo-outcome-title').textContent = success ? 'Your photo analysis is ready' : 'Photo analysis unavailable';
        get('photo-outcome-message').textContent = message;
        get('view-photo-results').hidden = !success;
        get('photo-continue-quiz').hidden = !success;
        get('photo-skip-quiz').hidden = success;
        get('retry-photo').hidden = success || !retry || !retakeAction;
        get('photo-quiz-note').textContent = success
            ? '12 questions for a more personalized analysis.' : '12 questions · No photo required';
        setDialog('modal-photo-outcome');
    }

    async function preview(source) {
        const attempt = ++revision;
        try {
            const image = await resizeImageForAdvancedApi(source);
            if (attempt !== revision) return;
            stopCamera();
            preparedPhoto = image;
            get('photo-preview').src = image;
            setDialog('modal-photo-preview');
        } catch (error) {
            if (attempt !== revision) return;
            stopCamera();
            successfulPhoto = null;
            showPhotoOutcome(error.name === 'Error' ? error.message : 'Choose a clear photo and try again.');
        }
    }

    async function triggerDirectCamera() {
        if (activeRequest || stream) return;
        const attempt = ++revision;
        retakeAction = triggerDirectCamera;
        try {
            const opened = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
                audio: false
            });
            if (attempt !== revision) {
                opened.getTracks().forEach(track => track.stop());
                return;
            }
            stream = opened;
            get('live-video').srcObject = stream;
            setDialog('modal-camera');
        } catch {
            if (attempt !== revision) return;
            successfulPhoto = null;
            showPhotoOutcome('Check camera permissions in your browser settings, or skip to the quiz.', false, false);
        }
    }

    function triggerGallery() {
        retakeAction = triggerGallery;
        const input = get('camera-input');
        input.value = '';
        input.click();
    }

    function retakePhoto() {
        cancelAnalysis();
        retakeAction?.();
    }

    async function submitPhoto() {
        if (!preparedPhoto || activeRequest) return;
        successfulPhoto = null;
        quizPhoto = null;
        selectAnalysis({ mode: 'shop' });
        const results = get('v2-results');
        results.hidden = true;
        results.replaceChildren();
        const legacyReport = get('legacy-report');
        legacyReport.hidden = true;
        legacyReport.querySelectorAll('input[type="checkbox"]').forEach(input => { input.checked = false; });
        recalcRoutineCart();
        if (currentStep !== 'home') goHome();

        const attempt = ++revision;
        const image = preparedPhoto;
        preparedPhoto = null;
        get('photo-preview').removeAttribute('src');

        if (!checkScanLimit()) {
            showPhotoOutcome('You have used your free photo scans for today. You can still take the quiz.', false, false);
            return;
        }

        const request = new AbortController();
        activeRequest = request;
        get('scanning-photo').src = image;
        get('modal-photo-scan').classList.add('is-scanning');
        setDialog('modal-photo-scan');
        const deadline = AbortSignal.timeout(30000);
        try {
            const response = await fetch('/api/skin-analysis', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image }),
                signal: AbortSignal.any([request.signal, deadline])
            });
            const result = await response.json();
            if (attempt !== revision) return;
            clearScan();
            if (!response.ok) {
                const canRetake = ['photo_quality', 'image', 'resolution', 'no_observations'].includes(result?.code);
                showPhotoOutcome(typeof result?.error === 'string' && result.error
                    ? result.error : 'Photo analysis is unavailable. Try again later or skip to the quiz.', false, canRetake);
            } else if (result?.warnings?.length) {
                showPhotoOutcome('Face the camera directly and retake your photo.');
            } else if (!result?.metrics || Array.isArray(result.metrics) ||
                typeof result.metrics !== 'object' || !Object.keys(result.metrics).length) {
                showPhotoOutcome('We did not get enough information. Retake the photo in good lighting.');
            } else {
                successfulPhoto = result;
                showPhotoOutcome('Choose how you would like to continue.', true);
            }
        } catch {
            if (attempt !== revision) return;
            clearScan();
            showPhotoOutcome(deadline.aborted ? 'Photo analysis timed out. Try again later or skip to the quiz.'
                : 'Photo analysis could not be reached. Check your connection or skip to the quiz.', false, false);
        } finally {
            if (attempt === revision) activeRequest = null;
        }
    }

    function openQuizModal(useCurrentPhoto = false) {
        revision++;
        stopCamera();
        quizPhoto = useCurrentPhoto ? successfulPhoto : null;
        get('quiz-intro').hidden = false;
        get('quiz-step').hidden = true;
        setDialog('modal-quiz');
    }

    function renderQuizQuestion() {
        const question = engine.QUESTIONS[quizIndex];
        get('quiz-position').textContent = `${quizIndex + 1}/${engine.QUESTIONS.length}`;
        get('quiz-progress').value = quizIndex + 1;
        get('quiz-prompt').textContent = question.prompt;
        get('quiz-continue').textContent = quizIndex === engine.QUESTIONS.length - 1 ? 'View My Results' : 'Continue';
        const multiple = question.kind === 'multiple';
        const options = question.options.map(option => {
            const label = document.createElement('label');
            const input = document.createElement('input');
            input.type = multiple ? 'checkbox' : 'radio';
            input.name = 'quiz-answer';
            input.value = option.id;
            input.checked = multiple ? (answers[question.id] ?? []).includes(option.id) : answers[question.id] === option.id;
            input.addEventListener('change', () => {
                if (!multiple) {
                    answers[question.id] = option.id;
                    return;
                }
                let values = answers[question.id] ?? [];
                if (input.checked) {
                    values = ['none', 'uncertain'].includes(option.id) ? [option.id]
                        : [...values.filter(id => id !== 'none' && id !== 'uncertain'), option.id];
                } else {
                    values = values.filter(id => id !== option.id);
                }
                answers[question.id] = values;
                get('quiz-options').querySelectorAll('input').forEach(box => { box.checked = values.includes(box.value); });
                get('quiz-allergens').hidden = !values.includes('ingredient_avoidance');
            });
            label.append(input, option.label);
            return label;
        });
        if (multiple) {
            const field = document.createElement('label');
            field.id = 'quiz-allergens';
            field.hidden = !(answers[question.id] ?? []).includes('ingredient_avoidance');
            const text = document.createElement('textarea');
            text.value = ingredients;
            text.addEventListener('input', () => { ingredients = text.value; });
            field.append('Ingredients to avoid, if known', text);
            options.push(field);
        }
        get('quiz-options').replaceChildren(...options);
        get('quiz-prompt').focus();
    }

    function profileRestrictions() {
        return [
            get('profile-pregnancy').checked && 'pregnancy_or_breastfeeding',
            get('profile-medication').checked && 'prescription_skin_treatment'
        ].filter(Boolean);
    }

    function quizInput() {
        const selections = answers.safety_restrictions;
        const known = profileRestrictions();
        const merged = selections?.length && !selections.includes('uncertain')
            ? [...new Set([...selections, ...known])] : selections;
        return {
            schemaVersion: engine.SCHEMA_VERSION,
            answers: { ...answers, safety_restrictions: merged },
            avoidedIngredients: ingredients.split(/[,\n]/).map(name => name.trim()).filter(Boolean)
        };
    }

    function showResults(photo, quiz) {
        const profile = profileRestrictions();
        const result = engine.buildCombinedRecommendationV2({
            photo, quiz, catalog: engine.PRODUCT_CATALOG,
            photoSafety: { status: 'unanswered', uncertain: true, ingredientDetailsNeeded: false,
                explicitlyNone: false, restrictions: { excludedIngredients: [], userRestrictions: profile } }
        });
        const labels = { photo_only: 'Photo analysis', quiz_only: 'Skin Quiz',
            combined: 'Photo analysis and Skin Quiz', none: 'Skin analysis' };
        const panel = get('v2-results');
        panel.replaceChildren();
        const add = (tag, text) => {
            const node = document.createElement(tag);
            node.textContent = text;
            panel.append(node);
            return node;
        };
        const title = add('h2', labels[result.route]);
        title.tabIndex = -1;
        if (result.analyses.A.observations) {
            const list = add('ul', '');
            for (const line of photoObservationLines({ metrics: result.analyses.A.observations })) {
                const item = document.createElement('li');
                item.textContent = line;
                list.append(item);
            }
        }
        if (result.now) add('p', 'NOW · ' + engine.SKIN_GOALS[result.now.goalId]);
        if (result.next) add('p', 'NEXT · ' + engine.SKIN_GOALS[result.next.goalId] + ' · Review before switching.');
        if (!result.now) {
            const message = {
                preference_evidence_gap: 'We need more information to support your chosen goal.',
                uncertain: 'Your answers and photo do not point to one clear priority.',
                insufficient_evidence: 'We do not have enough information to suggest a goal.'
            };
            add('p', message[result.decision.status] ?? message.insufficient_evidence);
        }
        if (result.products.allowed) {
            for (const [role, item] of [['Hero', result.products.hero], ['Option', result.products.option]]) {
                const product = engine.PRODUCT_CATALOG.find(entry => entry.productId === item.productId);
                if (product) add('p', role + ' · ' + product.name);
            }
        } else {
            const safetyHold = ['review_required', 'limited_review'].includes(result.products.status);
            add('p', safetyHold ? 'Product recommendations are on hold while we review your skincare precautions.'
                : 'No eligible products are available for this result.');
        }
        if (result.now) add('p', 'Check in after 4–5 weeks. Reassess in 5–12 weeks, usually at week 12.');
        const restart = add('button', 'Back to Home');
        restart.type = 'button';
        restart.className = 'btn-retake';
        restart.addEventListener('click', goHome);

        setDialog(null);
        get('legacy-report').hidden = true;
        panel.hidden = false;
        switchView('report');
        title.focus({ preventScroll: true });
    }

    Object.assign(window, {
        triggerDirectCamera,
        triggerGallery,
        captureLivePhoto() {
            const video = get('live-video');
            if (stream && video.videoWidth && video.videoHeight) void preview(video);
        },
        closeLiveCamera: cancelAnalysis,
        handlePhotoSelected(event) {
            const file = event.target.files?.[0];
            if (file) void preview(file);
        },
        openQuizModal
    });
    get('retake-photo').addEventListener('click', retakePhoto);
    get('retry-photo').addEventListener('click', retakePhoto);
    get('submit-photo').addEventListener('click', submitPhoto);
    get('view-photo-results').addEventListener('click', () => showResults(successfulPhoto));
    get('photo-continue-quiz').addEventListener('click', () => openQuizModal(true));
    get('photo-skip-quiz').addEventListener('click', () => openQuizModal());
    document.querySelectorAll('[data-analysis-close]').forEach(button => button.addEventListener('click', cancelAnalysis));
    get('quiz-start').addEventListener('click', () => {
        quizIndex = 0;
        get('quiz-intro').hidden = true;
        get('quiz-step').hidden = false;
        renderQuizQuestion();
    });
    get('quiz-back').addEventListener('click', () => {
        if (quizIndex === 0) {
            get('quiz-intro').hidden = false;
            get('quiz-step').hidden = true;
            get('quiz-start').focus();
            return;
        }
        quizIndex--;
        renderQuizQuestion();
    });
    get('quiz-continue').addEventListener('click', () => {
        if (quizIndex === engine.QUESTIONS.length - 1) showResults(quizPhoto, quizInput());
        else {
            quizIndex++;
            renderQuizQuestion();
        }
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && openDialog) cancelAnalysis();
    });
})();
