DO $$
DECLARE
  school uuid := '00000000-0000-0000-0000-000000000001';
  admin_actor uuid := '00000000-0000-0000-0000-000000000002';
  year_id uuid := '00000000-0000-0000-0000-000000000003';
  class_id uuid := '00000000-0000-0000-0000-000000000004';
  other_class uuid := '00000000-0000-0000-0000-000000000005';
  section_id uuid := '00000000-0000-0000-0000-000000000006';
  teacher1 uuid := '00000000-0000-0000-0000-000000000007';
  teacher2 uuid := '00000000-0000-0000-0000-000000000008';
  actor1 uuid := '00000000-0000-0000-0000-000000000011';
  actor2 uuid := '00000000-0000-0000-0000-000000000012';
  parent_id uuid := '00000000-0000-0000-0000-000000000013';
  student uuid := '00000000-0000-0000-0000-000000000014';
  assignment uuid;
  attendance uuid;
  marks_id uuid;
  new_assignment uuid;
  read_result jsonb;
  today date := (now() AT TIME ZONE 'UTC')::date;
  denied boolean;
  modules text[];
BEGIN
  IF has_table_privilege('authenticated', 'public.plan3_teaching_records', 'select')
    OR has_table_privilege('authenticated', 'public.plan3_publications', 'select')
    OR has_function_privilege('authenticated', 'public.plan3_teacher_read(uuid,uuid,uuid,uuid,uuid)', 'execute')
  THEN RAISE EXCEPTION 'Plan 3 data must be service-only'; END IF;

  INSERT INTO public.school_users VALUES (actor2, school, 'teacher', true);
  assignment := public.set_class_teacher_assignment(admin_actor, school, year_id, class_id, section_id, teacher1, NULL, NULL);
  attendance := public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, NULL, student,
    'attendance', 'Present', '', today, true, NULL, NULL);
  denied := false;
  BEGIN PERFORM public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, NULL, student,
    'attendance', 'Absent', '', today, true, NULL, NULL);
  EXCEPTION WHEN unique_violation THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Duplicate attendance was allowed'; END IF;
  marks_id := public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, NULL, student,
    'marks', 'Mathematics', '', today, false, 80, 100);
  PERFORM public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, marks_id, student,
    'marks', 'Mathematics', 'Published', today, true, 85, 100);
  IF NOT EXISTS (SELECT 1 FROM public.plan3_teaching_records WHERE id = marks_id AND published AND marks_obtained = 85)
  THEN RAISE EXCEPTION 'Marks could not be updated and published'; END IF;
  PERFORM public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, NULL, NULL,
    'homework', 'Reading', 'Chapter 1', today, true, NULL, NULL);
  PERFORM public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, NULL, NULL,
    'lesson_plan', 'Science', 'Lesson 1', today, false, NULL, NULL);
  read_result := public.plan3_teacher_read(actor1, school, year_id, class_id, section_id);
  IF jsonb_array_length(read_result->'records') <> 4 OR jsonb_array_length(read_result->'students') <> 1
  THEN RAISE EXCEPTION 'Assigned teacher did not see expected records and students'; END IF;

  denied := false;
  BEGIN PERFORM public.plan3_teacher_read(actor1, school, year_id, other_class, NULL);
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Unassigned class was readable'; END IF;
  denied := false;
  BEGIN PERFORM public.plan3_teacher_write(actor2, school, year_id, class_id, section_id, NULL, student,
    'message', 'Hello', 'Message', today, true, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Unassigned teacher wrote a message'; END IF;
  denied := false;
  BEGIN PERFORM public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, NULL, teacher1,
    'message', 'Hello', 'Message', today, true, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Teacher wrote to a student outside the assignment'; END IF;

  UPDATE public.parent_accounts SET must_change_password = true WHERE user_id = parent_id;
  denied := false;
  BEGIN PERFORM public.plan3_parent_message(parent_id, student, 'Question', 'Hello teacher');
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Parent awaiting password change sent a message'; END IF;
  IF EXISTS (SELECT 1 FROM public.plan3_teaching_records WHERE kind = 'message')
  THEN RAISE EXCEPTION 'Blocked message was persisted'; END IF;
  UPDATE public.parent_accounts SET must_change_password = false WHERE user_id = parent_id;
  PERFORM public.plan3_parent_message(parent_id, student, 'Question', 'Hello teacher');
  denied := false;
  BEGIN PERFORM public.plan3_parent_message(actor2, student, 'Question', 'Hello');
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Unlinked parent sent a message'; END IF;
  PERFORM public.plan3_admin_write(admin_actor, school, NULL, student, 'fee_reminder', 'Fees', 'Due soon', today, true);
  denied := false;
  BEGIN PERFORM public.plan3_admin_write(admin_actor, school, NULL, NULL, 'fee_reminder', 'Fees', 'Due soon', today, true);
  EXCEPTION WHEN invalid_parameter_value THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Fee reminder was allowed school-wide'; END IF;

  new_assignment := public.set_class_teacher_assignment(admin_actor, school, year_id, class_id, section_id, teacher2, assignment, 'Handover');
  denied := false;
  BEGIN PERFORM public.plan3_teacher_read(actor1, school, year_id, class_id, section_id);
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Former teacher still has read access'; END IF;
  denied := false;
  BEGIN PERFORM public.plan3_teacher_write(actor1, school, year_id, class_id, section_id, attendance, student,
    'attendance', 'Absent', '', today, true, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Former teacher still has write access'; END IF;
  read_result := public.plan3_teacher_read(actor2, school, year_id, class_id, section_id);
  IF jsonb_array_length(read_result->'records') <> 5
  THEN RAISE EXCEPTION 'Teaching history did not survive reassignment'; END IF;

  FOREACH modules SLICE 1 IN ARRAY ARRAY[ARRAY['fees'], ARRAY['payroll']] LOOP
    UPDATE public.schools SET enabled_modules = modules WHERE id = school;
    denied := false;
    BEGIN PERFORM public.plan3_teacher_read(actor2, school, year_id, class_id, section_id);
    EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
    IF NOT denied THEN RAISE EXCEPTION 'Plan 1 or 2 allowed teaching access'; END IF;
    denied := false;
    BEGIN PERFORM public.plan3_admin_write(admin_actor, school, NULL, NULL, 'circular', 'Notice', '', today, true);
    EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
    IF NOT denied THEN RAISE EXCEPTION 'Plan 1 or 2 allowed publications'; END IF;
    denied := false;
    BEGIN PERFORM public.plan3_parent_message(parent_id, student, 'Question', 'Hello');
    EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
    IF NOT denied THEN RAISE EXCEPTION 'Plan 1 or 2 allowed messages'; END IF;
  END LOOP;
  UPDATE public.schools SET enabled_modules = ARRAY['parent_portal'] WHERE id = school;
  UPDATE public.school_subscriptions SET expires_on = today - 1 WHERE school_id = school;
  denied := false;
  BEGIN PERFORM public.plan3_teacher_read(actor2, school, year_id, class_id, section_id);
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Expired subscription allowed teaching access'; END IF;
  UPDATE public.school_subscriptions SET expires_on = today WHERE school_id = school;
  PERFORM public.plan3_teacher_read(actor2, school, year_id, class_id, section_id);
  PERFORM public.set_class_teacher_assignment(admin_actor, school, year_id, class_id, section_id, NULL, new_assignment, 'Removal');
  denied := false;
  BEGIN PERFORM public.plan3_teacher_read(actor2, school, year_id, class_id, section_id);
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Removed teacher still has access'; END IF;
  IF (SELECT count(*) FROM public.plan3_teaching_records WHERE school_id = school) <> 5
  THEN RAISE EXCEPTION 'Teaching history did not survive removal'; END IF;
END;
$$;
