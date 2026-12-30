import { Router } from 'express'
import type { RowDataPacket } from 'mysql2'
import { pool } from '../config/db.js'
import { requireAuth, requireRole } from '../middleware/authMiddleware.js'

interface StudentProfileRow extends RowDataPacket {
  id: string
  name: string
  email: string
  className: string | null
  academicYear: string | null
  roll: string | null
  guardian: string | null
  guardianPhone: string | null
  enrolledDate: string | null
}

interface NoticeRow extends RowDataPacket {
  title: string
  detail: string
  eventDate: string | null
  createdAt: string
}

interface ExamRow extends RowDataPacket {
  name: string
  detail: string
  status: string
  startDate: string
}

const router = Router()
router.use(requireAuth, requireRole('student'))

router.get('/dashboard', async (req, res) => {
  const userId = Number(req.user?.id)

  if (!Number.isInteger(userId) || userId < 1) {
    res.status(401).json({ error: 'Invalid student session.' })
    return
  }

  const [studentsTableExists, noticesTableExists, examsTableExists] = await Promise.all([
    tableExists('students'),
    tableExists('notices'),
    tableExists('exams'),
  ])

  let student: StudentProfileRow | null = null
  if (studentsTableExists) {
    const [rows] = await pool.execute<StudentProfileRow[]>(`
      SELECT s.registration_no AS id,
             u.full_name AS name,
             u.email,
             CONCAT(c.class_name, ' - ', c.section) AS className,
             c.academic_year AS academicYear,
             s.roll_number AS roll,
             s.guardian_name AS guardian,
             s.guardian_phone AS guardianPhone,
             DATE_FORMAT(s.enrollment_date, '%b %d, %Y') AS enrolledDate
      FROM students s
      JOIN users u ON u.user_id = s.user_id
      LEFT JOIN classes c ON c.class_id = s.class_id
      WHERE s.user_id = ?
      LIMIT 1
    `, [userId])
    student = rows[0] ?? null
  }

  const recentNotices: NoticeRow[] = []
  if (noticesTableExists) {
    const [noticeRows] = await pool.execute<NoticeRow[]>(`
      SELECT title,
             content AS detail,
             DATE_FORMAT(event_date, '%Y-%m-%d') AS eventDate,
             created_at AS createdAt
      FROM notices
      WHERE target_role = 'all' OR target_role = 'student'
      ORDER BY created_at DESC
      LIMIT 5
    `)
    recentNotices.push(...noticeRows)
  }

  let nextExamination: ExamRow | null = null
  let upcomingExaminationCount = 0
  if (examsTableExists) {
    const [examRows] = await pool.execute<ExamRow[]>(`
      SELECT exam_name AS name,
             CONCAT('Starts ', DATE_FORMAT(start_date, '%b %d, %Y')) AS detail,
             IF(is_published = 1, 'Published', 'Draft') AS status,
             DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate
      FROM exams
      WHERE is_published = 1 AND end_date >= CURRENT_DATE
      ORDER BY start_date
      LIMIT 1
    `)
    nextExamination = examRows[0] ?? null

    const [countRows] = await pool.execute<Array<RowDataPacket & { total: number }>>(`
      SELECT COUNT(*) AS total
      FROM exams
      WHERE is_published = 1 AND end_date >= CURRENT_DATE
    `)
    upcomingExaminationCount = countRows[0]?.total ?? 0
  }

  res.json({
    student: student
      ? {
          id: student.id,
          name: student.name,
          email: student.email,
          className: student.className,
          academicYear: student.academicYear,
          roll: student.roll,
          guardian: student.guardian,
          guardianPhone: student.guardianPhone,
          enrolledDate: student.enrolledDate,
        }
      : null,
    kpis: {
      attendanceRate: 0,
      presentDays: 0,
      totalAttendanceDays: 0,
      pendingTasks: 0,
      assignmentCount: 0,
      projectCount: 0,
      lastTermScore: null,
      totalPossibleScore: null,
      nextExamination,
      upcomingExaminationCount,
    },
    upcomingAssignments: [],
    recentNotices,
    learningResources: [],
  })
})

async function tableExists(tableName: string): Promise<boolean> {
  const [rows] = await pool.execute<Array<RowDataPacket & { exists_count: number }>>(`
    SELECT COUNT(*) AS exists_count
    FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name = ?
  `, [tableName])
  return (rows[0]?.exists_count ?? 0) > 0
}

export default router
