import { XMLParser } from 'fast-xml-parser'
import { errors } from './errors.js'

export type XmlValue = string | number | boolean | null | undefined | XmlNode | XmlValue[]

export type XmlNode = {
    [name: string]: XmlValue
}

const escapeXml = (value: string): string => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

const renderValue = (name: string, value: XmlValue): string => {
    if (value === undefined) {
        return ''
    }

    if (Array.isArray(value)) {
        return value.map((item) => renderValue(name, item)).join('')
    }

    if (value === null) {
        return `<${name}/>`
    }

    if (typeof value === 'object') {
        return `<${name}>${Object.entries(value).map(([child, item]) => renderValue(child, item)).join('')}</${name}>`
    }

    return `<${name}>${escapeXml(String(value))}</${name}>`
}

export const renderXml = (root: string, body: XmlNode): string => {
    const content = Object.entries(body).map(([name, value]) => renderValue(name, value)).join('')

    return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://s3.amazonaws.com/doc/2006-03-01/">`
        + `${content}</${root}>`
}

export const renderErrorXml = (fields: Record<string, string>): string => {
    const content = Object.entries(fields).map(([name, value]) => renderValue(name, value)).join('')

    return `<?xml version="1.0" encoding="UTF-8"?>\n<Error>${content}</Error>`
}

const parser = new XMLParser({
    ignoreAttributes: true,
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: true,
    processEntities: true,
    isArray: (name) => ['Part', 'Object', 'Grant'].includes(name),
})

export const parseXml = (body: Buffer): XmlNode => {
    if (body.length === 0) {
        throw errors.malformedXml()
    }

    try {
        const parsed = parser.parse(body.toString('utf8'), true) as XmlNode

        return parsed
    } catch {
        throw errors.malformedXml()
    }
}

export const xmlText = (value: XmlValue): string | undefined => {
    if (typeof value === 'string') {
        return value
    }

    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }

    return undefined
}

export const xmlNode = (value: XmlValue): XmlNode | undefined => {
    return value !== null && typeof value === 'object' && ! Array.isArray(value) ? value : undefined
}

export const xmlList = (value: XmlValue): XmlValue[] => {
    if (value === undefined || value === null) {
        return []
    }

    return Array.isArray(value) ? value : [value]
}
