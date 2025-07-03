const request = require('supertest');
const app = require('./index');
const axios = require('axios');

jest.mock('axios');

describe('GET /health', () => {
  it('должен возвращать статус ok', async () => {
    const res = await request(app).get('/health');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /webhook бизнес-логика', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  it('отправляет сообщение при упоминании в комментарии', async () => {
    const res = await request(app)
      .post('/webhook')
      .send({
        object: 'instagram',
        entry: [
          {
            changes: [
              {
                field: 'mentions',
                value: {
                  mentioned_id: 'TEST_USER_ID',
                  comment_id: '123456789',
                  sender_id: 'TEST_SENDER_ID'
                }
              }
            ]
          }
        ]
      });
    expect(res.statusCode).toBe(200);
    expect(res.text).toBe('EVENT_RECEIVED');
    expect(axios.post).toHaveBeenCalled();
    const call = axios.post.mock.calls[0];
    expect(call[0]).toMatch(/graph\.facebook\.com/);
    expect(call[1].recipient.id).toBe('TEST_SENDER_ID');
    expect(call[1].message.quick_replies).toBeDefined();
  });

  it('отправляет приз при quick reply ALREADY_SUBSCRIBED', async () => {
    const res = await request(app)
      .post('/webhook')
      .send({
        object: 'page',
        entry: [
          {
            messaging: [
              {
                sender: { id: 'TEST_USER_ID' },
                message: { quick_reply: { payload: 'ALREADY_SUBSCRIBED' } }
              }
            ]
          }
        ]
      });
    expect(res.statusCode).toBe(200);
    expect(res.text).toBe('EVENT_RECEIVED');
    expect(axios.post).toHaveBeenCalled();
    const call = axios.post.mock.calls[0];
    expect(call[1].recipient.id).toBe('TEST_USER_ID');
    expect(call[1].message.quick_replies[0].title).toMatch(/Забрать приз/);
  });
}); 