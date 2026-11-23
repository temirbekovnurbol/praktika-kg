import {test} from 'node:test';import assert from 'node:assert/strict';import {radiusSchema,safeReturnTo,roleSchema,sessionSchema} from '../src/lib/contracts';
test('radius boundaries',()=>{for(const n of [20,2000])assert.equal(radiusSchema.safeParse(n).success,true);for(const n of [19,2001,NaN,Infinity,20.2])assert.equal(radiusSchema.safeParse(n).success,false);});
test('return paths cannot be external',()=>{for(const s of ['https://evil.invalid','//evil.invalid','/\\evil','/\r\nfoo'])assert.equal(safeReturnTo(s,'/login'),'/login');assert.equal(safeReturnTo('/student','/login'),'/student');});
test('unknown roles rejected',()=>{assert.equal(roleSchema.safeParse('OWNER').success,false);assert.equal(sessionSchema.safeParse({user:{role:'ADMIN'}}).success,false);});
