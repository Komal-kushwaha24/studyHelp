import { createContext, useContext } from 'react'

const CourseWorkspaceContext = createContext(null)

/**
 * Shared selection context across all 5 course workspace tabs
 * (`Original Content`, `AI Notes`, `AI Summary`, `AI Flashcards`, `AI Quizzes`)
 * and the persistent right-side `MissT Tutor` document-grounded panel.
 */
export function CourseWorkspaceProvider({ value, children }) {
  return (
    <CourseWorkspaceContext.Provider value={value}>
      {children}
    </CourseWorkspaceContext.Provider>
  )
}

export function useCourseWorkspace() {
  const ctx = useContext(CourseWorkspaceContext)
  if (!ctx) {
    throw new Error('useCourseWorkspace must be used inside CourseWorkspaceProvider')
  }
  return ctx
}
