-- Media Buying Hub V16.8 — canonical onboarding checklist draft
--
-- Creates (or replaces) the current draft with the approved six-phase
-- onboarding process. The published checklist remains unchanged until a
-- manager reviews the draft and selects Publish changes in the application.
-- Exact text matches reuse their existing item_key so completed progress can
-- be preserved when the draft is published.
--
-- Apply after 0031_v16_7_checklist_propagation.sql.

BEGIN;

DO $$
DECLARE
  selected_template_id uuid;
  published_version_id uuid;
  draft_version_id uuid;
  next_version_number int;
BEGIN
  SELECT template.id, version.id
  INTO selected_template_id, published_version_id
  FROM public.checklist_templates template
  JOIN public.checklist_template_versions version
    ON version.template_id = template.id
   AND version.status = 'published'
  ORDER BY version.published_at DESC, template.created_at, template.id
  LIMIT 1;

  IF selected_template_id IS NULL OR published_version_id IS NULL THEN
    RAISE EXCEPTION 'No published checklist template is available.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1
  FROM public.checklist_templates
  WHERE id = selected_template_id
  FOR UPDATE;

  SELECT id
  INTO draft_version_id
  FROM public.checklist_template_versions
  WHERE template_id = selected_template_id
    AND status = 'draft'
  LIMIT 1
  FOR UPDATE;

  IF draft_version_id IS NULL THEN
    SELECT coalesce(max(version_number), 0) + 1
    INTO next_version_number
    FROM public.checklist_template_versions
    WHERE template_id = selected_template_id;

    INSERT INTO public.checklist_template_versions (
      template_id,
      version_number,
      status
    )
    VALUES (
      selected_template_id,
      next_version_number,
      'draft'
    )
    RETURNING id INTO draft_version_id;
  ELSE
    -- The requested checklist is authoritative for the editable draft. This
    -- never touches the currently published process or any client progress.
    DELETE FROM public.checklist_template_phases
    WHERE template_version_id = draft_version_id;
  END IF;

  INSERT INTO public.checklist_template_phases (
    template_version_id,
    phase_key,
    phase_order,
    phase_name,
    is_active
  )
  SELECT
    draft_version_id,
    phase.phase_key,
    phase.phase_order,
    phase.phase_name,
    true
  FROM (
    VALUES
      ('secure-access-take-over-communication', 1, 'Secure Access & Take Over Communication'),
      ('define-product-test', 2, 'Define the Product and Test'),
      ('build-funnel', 3, 'Build the Funnel'),
      ('tracking-technical-qa', 4, 'Complete Tracking and Technical QA'),
      ('creatives-campaign', 5, 'Produce Creatives and Build the Campaign'),
      ('launch-verify', 6, 'Launch and Verify')
  ) AS phase(phase_key, phase_order, phase_name)
  ORDER BY phase.phase_order;

  INSERT INTO public.checklist_template_items (
    template_version_id,
    phase_id,
    item_key,
    phase_number,
    phase_name,
    item_order,
    item_text,
    is_required,
    is_active
  )
  SELECT
    draft_version_id,
    phase.id,
    coalesce(existing_item.item_key, specification.item_key),
    phase.phase_order,
    phase.phase_name,
    specification.item_order,
    specification.item_text,
    true,
    true
  FROM (
    VALUES
      ('secure-access-take-over-communication', 1, 'secure-required-platform-access', 'Secure access to Facebook Business Manager, Facebook Ads, Facebook Page, Instagram, Shopify, domain/DNS, Stripe, Pixel, Events Manager, Slack and client folders.'),
      ('secure-access-take-over-communication', 2, 'review-recent-client-history', 'Review the recent Slack history, previous promises, tests, results, blockers and deadlines.'),
      ('secure-access-take-over-communication', 3, 'confirm-current-client-status', 'Confirm the client''s current status before communicating.'),
      ('secure-access-take-over-communication', 4, 'introduce-account-owner', 'Introduce yourself as the account owner.'),
      ('secure-access-take-over-communication', 5, 'schedule-alignment-call', 'Schedule an alignment call when necessary.'),

      ('define-product-test', 6, 'select-approve-product', 'Select and approve the product.'),
      ('define-product-test', 7, 'define-target-geo', 'Define the target GEO.'),
      ('define-product-test', 8, 'define-customer-main-desire', 'Define the customer''s main desire.'),
      ('define-product-test', 9, 'define-offer-advertising-angle', 'Define the offer and advertising angle.'),
      ('define-product-test', 10, 'select-funnel-landing-page-sop', 'Select the funnel type and landing-page SOP.'),
      ('define-product-test', 11, 'set-funnel-campaign-deadlines', 'Set the funnel and campaign deadlines.'),
      ('define-product-test', 12, 'record-test-client-tracker', 'Record the test information in the client tracker.'),

      ('build-funnel', 13, 'send-landing-page-brief', 'Send the complete landing-page brief to the builder.'),
      ('build-funnel', 14, 'build-landing-page', 'Build the landing page.'),
      ('build-funnel', 15, 'review-page-request-corrections', 'Review the page and request corrections.'),
      ('build-funnel', 16, 'approve-desktop-mobile-pages', 'Approve the final desktop and mobile versions.'),
      ('build-funnel', 17, 'connect-final-domain', 'Connect and configure the final domain.'),
      ('build-funnel', 18, 'configure-store-checkout', 'Configure currency, payment methods, shipping and checkout.'),
      ('build-funnel', 19, 'record-funnel-url', 'Add the final Funnel URL to the client tracker.'),

      ('tracking-technical-qa', 20, 'install-meta-pixel', 'Install the Meta Pixel.'),
      ('tracking-technical-qa', 21, 'activate-conversions-api', 'Activate Conversions API.'),
      ('tracking-technical-qa', 22, 'validate-conversion-events', 'Validate the required conversion events.'),
      ('tracking-technical-qa', 23, 'test-page-cart-checkout', 'Test the page, product selection, cart and checkout.'),
      ('tracking-technical-qa', 24, 'verify-commerce-settings', 'Verify prices, discounts, shipping and payment methods.'),
      ('tracking-technical-qa', 25, 'test-full-funnel-devices', 'Test the complete funnel on desktop and mobile.'),
      ('tracking-technical-qa', 26, 'resolve-launch-blockers', 'Resolve every launch-blocking issue.'),
      ('tracking-technical-qa', 27, 'approve-funnel-paid-traffic', 'Approve the funnel for paid traffic.'),

      ('creatives-campaign', 28, 'research-competitors-active-ads', 'Research relevant competitors and active ads.'),
      ('creatives-campaign', 29, 'define-creative-concepts', 'Define three distinct creative concepts.'),
      ('creatives-campaign', 30, 'produce-creatives', 'Produce the creatives.'),
      ('creatives-campaign', 31, 'write-primary-copy-headlines', 'Write the primary copy and headlines.'),
      ('creatives-campaign', 32, 'approve-creative-package', 'Review and approve the creative package.'),
      ('creatives-campaign', 33, 'build-approved-campaign', 'Build the campaign with the approved objective, event, GEO, audience and budget.'),
      ('creatives-campaign', 34, 'add-campaign-assets', 'Add the approved creatives, copy and landing-page URL.'),
      ('creatives-campaign', 35, 'review-campaign-settings', 'Review every campaign, ad set and ad setting.'),
      ('creatives-campaign', 36, 'approve-campaign-launch', 'Approve the campaign for launch.'),

      ('launch-verify', 37, 'schedule-publish-campaign', 'Schedule or publish the campaign in the target market''s timezone.'),
      ('launch-verify', 38, 'confirm-campaign-approval', 'Confirm that the campaign, ad set and ads are approved.'),
      ('launch-verify', 39, 'confirm-campaign-components-active', 'Confirm that every campaign component is active.'),
      ('launch-verify', 40, 'verify-spend-started', 'Verify that spend has started.'),
      ('launch-verify', 41, 'verify-correct-funnel-traffic', 'Verify that traffic is reaching the correct funnel.'),
      ('launch-verify', 42, 'verify-tracking-events', 'Verify that tracking events are being received.'),
      ('launch-verify', 43, 'record-actual-launch-date', 'Record the actual launch date.'),
      ('launch-verify', 44, 'update-client-status-live', 'Update the client status to `Live`.'),
      ('launch-verify', 45, 'notify-client-campaign-active', 'Notify the client that the campaign is active.')
  ) AS specification(phase_key, item_order, item_key, item_text)
  JOIN public.checklist_template_phases phase
    ON phase.template_version_id = draft_version_id
   AND phase.phase_key = specification.phase_key
  LEFT JOIN LATERAL (
    SELECT published_item.item_key
    FROM public.checklist_template_items published_item
    WHERE published_item.template_version_id = published_version_id
      AND lower(btrim(published_item.item_text)) = lower(btrim(specification.item_text))
    ORDER BY published_item.item_order
    LIMIT 1
  ) existing_item ON true
  ORDER BY specification.item_order;
END;
$$;

COMMIT;

-- Verification: every boolean should be true. Review this draft in the
-- application and publish it only after confirming the content.
WITH draft AS (
  SELECT version.id, version.version_number
  FROM public.checklist_template_versions version
  WHERE version.status = 'draft'
  ORDER BY version.version_number DESC
  LIMIT 1
)
SELECT
  (SELECT count(*) = 1 FROM draft) AS onboarding_draft_ready,
  (
    SELECT count(*) = 6
    FROM public.checklist_template_phases phase
    JOIN draft ON draft.id = phase.template_version_id
    WHERE phase.is_active
  ) AS draft_has_six_phases,
  (
    SELECT count(*) = 45
    FROM public.checklist_template_items item
    JOIN draft ON draft.id = item.template_version_id
    WHERE item.is_active
  ) AS draft_has_45_items,
  NOT EXISTS (
    SELECT 1
    FROM public.checklist_template_items item
    JOIN draft ON draft.id = item.template_version_id
    WHERE NOT item.is_required OR NOT item.is_active
  ) AS every_item_is_active_and_required,
  NOT EXISTS (
    SELECT 1
    FROM public.checklist_template_phases phase
    JOIN draft ON draft.id = phase.template_version_id
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.checklist_template_items item
      WHERE item.phase_id = phase.id
        AND item.is_active
    )
  ) AS every_phase_has_items,
  (SELECT version_number FROM draft) AS draft_version;
