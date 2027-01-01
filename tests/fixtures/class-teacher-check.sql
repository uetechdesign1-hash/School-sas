DO $$
DECLARE
  s uuid := '00000000-0000-0000-0000-000000000001';
  a uuid := '00000000-0000-0000-0000-000000000002';
  y uuid := '00000000-0000-0000-0000-000000000003';
  c uuid := '00000000-0000-0000-0000-000000000004';
  c2 uuid := '00000000-0000-0000-0000-000000000005';
  sec uuid := '00000000-0000-0000-0000-000000000006';
  t1 uuid := '00000000-0000-0000-0000-000000000007';
  t2 uuid := '00000000-0000-0000-0000-000000000008';
  id1 uuid; id2 uuid; id3 uuid;
BEGIN
  IF has_table_privilege('authenticated', 'public.class_teacher_assignments', 'select')
     OR has_function_privilege('authenticated', 'public.set_class_teacher_assignment(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)', 'execute')
     OR NOT has_function_privilege('service_role', 'public.set_class_teacher_assignment(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)', 'execute') THEN
    RAISE EXCEPTION 'Invalid assignment privileges';
  END IF;
  id1 := public.set_class_teacher_assignment(a,s,y,c,sec,t1,NULL,'');
  id2 := public.set_class_teacher_assignment(a,s,y,c2,NULL,t1,NULL,'');
  IF (SELECT count(*) FROM public.class_teacher_assignments WHERE staff_id=t1 AND unassigned_at IS NULL) <> 2 THEN
    RAISE EXCEPTION 'Multiple classes not assigned';
  END IF;
  BEGIN
    PERFORM public.set_class_teacher_assignment(a,s,y,c,NULL,t2,NULL,'');
    RAISE EXCEPTION 'Whole class assignment accepted despite sections';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.set_class_teacher_assignment(a,s,y,c,sec,t2,NULL,'');
    RAISE EXCEPTION 'Stale assignment accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  id3 := public.set_class_teacher_assignment(a,s,y,c,sec,t2,id1,'Resigned');
  IF NOT EXISTS (SELECT 1 FROM public.class_teacher_assignments WHERE id=id1 AND unassignment_reason='Resigned' AND unassigned_at IS NOT NULL)
     OR NOT EXISTS (SELECT 1 FROM public.class_teacher_assignments WHERE id=id3 AND unassigned_at IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.class_teacher_assignments WHERE id=id2 AND unassigned_at IS NULL) THEN
    RAISE EXCEPTION 'Handover or history incorrect';
  END IF;
  UPDATE public.staff SET status='resigned' WHERE id=t2;
  PERFORM public.set_class_teacher_assignment(a,s,y,c,sec,NULL,id3,'Left school');
  IF (SELECT count(*) FROM public.class_teacher_assignments WHERE class_id=c AND unassigned_at IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION 'Removal did not retain history';
  END IF;
  IF (SELECT count(*) FROM public.student_attendance) <> 1 OR (SELECT count(*) FROM public.homework) <> 1
     OR (SELECT count(*) FROM public.marks) <> 1 OR (SELECT count(*) FROM public.lesson_plans) <> 1 THEN
    RAISE EXCEPTION 'Existing educational records changed';
  END IF;
  UPDATE public.schools SET enabled_modules=ARRAY['fees'] WHERE id=s;
  BEGIN
    PERFORM public.set_class_teacher_assignment(a,s,y,c2,NULL,NULL,id2,'');
    RAISE EXCEPTION 'Plan 1 accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.schools SET enabled_modules=ARRAY['payroll'] WHERE id=s;
  BEGIN
    PERFORM public.set_class_teacher_assignment(a,s,y,c2,NULL,NULL,id2,'');
    RAISE EXCEPTION 'Plan 2 accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.schools SET enabled_modules=ARRAY['parent_portal'] WHERE id=s;
  INSERT INTO public.sections VALUES ('00000000-0000-0000-0000-000000000021', s, c2, 'A');
  IF NOT EXISTS (SELECT 1 FROM public.class_teacher_assignments WHERE id=id2
    AND unassigned_at IS NOT NULL AND unassignment_reason='Class was divided into sections.') THEN
    RAISE EXCEPTION 'New section did not close the whole-class assignment';
  END IF;
  DELETE FROM public.staff WHERE id=t1;
  IF NOT EXISTS (SELECT 1 FROM public.class_teacher_assignments WHERE id=id1 AND staff_name='First Teacher')
    OR NOT EXISTS (SELECT 1 FROM public.class_teacher_assignments WHERE id=id2) THEN
    RAISE EXCEPTION 'Deleting staff removed assignment history';
  END IF;
END $$;

SET ROLE authenticated;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000013';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.class_teacher_assignment_events) <> 4 THEN
    RAISE EXCEPTION 'Parent event visibility incorrect';
  END IF;
END $$;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000015';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.class_teacher_assignment_events) <> 0 THEN
    RAISE EXCEPTION 'Unrelated user can read teacher events';
  END IF;
END $$;
RESET ROLE;
