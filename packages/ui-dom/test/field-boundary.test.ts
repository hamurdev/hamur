import { describe, expect, it } from 'vitest'
import { createFieldBoundary } from '../src/field-boundary'

describe('createFieldBoundary', () => {
  it('has no label, no name and no state of a field', () => {
    const { field, labelable, form, fieldsetDisabled } = createFieldBoundary()
    expect(field.name).toBeUndefined()
    expect(field.disabled).toBeUndefined()
    expect(field.state.valid).toBeNull()
    expect(fieldsetDisabled).toBeUndefined()
    expect(labelable.labelId).toBeUndefined()
    expect(labelable.getDescriptionProps({ id: 'a' })).toEqual({ id: 'a' })
    field.registerFieldControl(Symbol('control'), undefined)
    expect(form.formRef.current.fields.size).toBe(0)
  })

  it('names, describes and marks its controls with what it is given, read at each use', () => {
    const given = { labelId: 'label', descriptionIds: ['hint'], invalid: false, disabled: false }
    const { field, labelable } = createFieldBoundary(given)
    expect(labelable.labelId).toBe('label')
    expect(labelable.getDescriptionProps({ 'aria-describedby': 'own' })).toEqual({
      'aria-describedby': 'own hint',
    })
    expect(field.state.valid).toBeNull()
    Object.assign(given, { invalid: true, disabled: true, descriptionIds: ['hint', 'error'] })
    expect(field.invalid).toBe(true)
    expect(field.state).toMatchObject({ valid: false, disabled: true })
    expect(field.validation.getValidationProps(false, {})).toEqual({ 'aria-invalid': true })
    expect(labelable.getDescriptionProps({})).toEqual({ 'aria-describedby': 'hint error' })
  })

  it('merges description IDs once in first-occurrence order', () => {
    const given = { descriptionIds: ['hint', 'error', 'hint'] }
    const { labelable } = createFieldBoundary(given)
    const props = { id: 'control', 'aria-describedby': 'own\t hint own' }
    const merged = labelable.getDescriptionProps(props)
    expect(merged).toEqual({ id: 'control', 'aria-describedby': 'own hint error' })
    expect(labelable.getDescriptionProps(merged)).toEqual(merged)

    given.descriptionIds = ['help', 'own']
    expect(labelable.getDescriptionProps(props)).toEqual({
      id: 'control',
      'aria-describedby': 'own hint help',
    })
  })

  it('splits only ASCII whitespace and omits empty description lists', () => {
    const given = { descriptionIds: ['hint\nerror', 'a\u00a0b'] }
    const { labelable } = createFieldBoundary(given)
    expect(labelable.getDescriptionProps({ 'aria-describedby': 'hint\fa\u00a0b\r' })).toEqual({
      'aria-describedby': 'hint a\u00a0b error',
    })
    given.descriptionIds = [' \t']
    expect(labelable.getDescriptionProps({})['aria-describedby']).toBeUndefined()
  })

  it('shares nothing between two components', () => {
    const first = createFieldBoundary()
    const second = createFieldBoundary()
    expect(first.field.validation.inputRef).not.toBe(second.field.validation.inputRef)
    expect(first.form.formRef.current.fields).not.toBe(second.form.formRef.current.fields)
  })
})
